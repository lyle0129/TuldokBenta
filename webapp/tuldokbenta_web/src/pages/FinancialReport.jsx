// pages/FinancialReport.jsx
import { useEffect, useMemo, useState } from "react";
import {
  Banknote,
  ChevronDown,
  Download,
  Percent,
  Receipt,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useClosedSalesWindow, useOpenSales } from "../hooks/useSales";
import { useExpenseCategories, useExpenses } from "../hooks/useExpenses";
import { useActiveShop } from "../hooks/useActiveShop";
import { useFeedback } from "../context/FeedbackContext";
import RangeStepper from "../components/reporting/RangeStepper";
import ReportSalesList from "../components/reporting/ReportSalesList";
import ChartTooltip from "../components/charts/ChartTooltip";
import SearchInput from "../components/shared/SearchInput";
import Pagination from "../components/shared/Pagination";
import { Select } from "../components/ui";
import { alertClass, inputClass, labelClass } from "../components/shared/fieldStyles";
import { shiftRange, todayISODate } from "../utils/dateRange";
import { formatCurrency, formatDayLabel } from "../utils/format";
import {
  PNL_BASIS,
  PNL_DATE_PRESETS,
  computePnlReport,
  formatSignedCurrency,
  matchPnlPreset,
  normalizeExpenseDate,
  pnlPresetRange,
} from "../utils/pnlMetrics";
import { exportPnlReportXlsx } from "../utils/exportXlsx";

const GRANULARITIES = [
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "yearly", label: "Yearly" },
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

const KPI_ACCENTS = {
  blue: {
    value: "text-blue-700 dark:text-blue-400",
    chip: "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300",
  },
  green: {
    value: "text-green-700 dark:text-green-400",
    chip: "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300",
  },
  amber: {
    value: "text-amber-700 dark:text-amber-400",
    chip: "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
  },
  indigo: {
    value: "text-indigo-700 dark:text-indigo-400",
    chip: "bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300",
  },
  red: {
    value: "text-red-700 dark:text-red-400",
    chip: "bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300",
  },
};

const PnlKpiTile = ({
  label,
  value,
  sub,
  hint,
  breakdown,
  icon: Icon,
  accent = "blue",
}) => {
  const colors = KPI_ACCENTS[accent] ?? KPI_ACCENTS.blue;

  return (
    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-5 transition-colors">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-600 dark:text-gray-400">
            {label}
          </p>
          <p className={`text-2xl font-bold mt-1 break-words tabular-nums ${colors.value}`}>
            {value}
          </p>
          {sub && (
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
              {sub}
            </p>
          )}
        </div>

        {Icon && (
          <span
            className={`w-11 h-11 flex-shrink-0 rounded-full flex items-center justify-center ${colors.chip}`}
          >
            <Icon size={22} aria-hidden="true" />
          </span>
        )}
      </div>

      {breakdown?.length > 0 && (
        <dl className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 space-y-1.5">
          {breakdown.map((part) => (
            <div
              key={part.label}
              className="flex items-baseline justify-between gap-3"
            >
              <dt className="text-xs text-gray-600 dark:text-gray-400 min-w-0">
                {part.label}
              </dt>
              <dd className="text-sm font-semibold text-gray-800 dark:text-gray-100 flex-shrink-0 tabular-nums">
                {part.value}
                {part.sub && (
                  <span className="ml-1.5 text-xs font-normal text-gray-500 dark:text-gray-400">
                    {part.sub}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {hint && (
        <p
          className={`text-xs text-gray-500 dark:text-gray-400 mt-3 ${
            breakdown?.length > 0
              ? ""
              : "pt-3 border-t border-gray-200 dark:border-gray-700"
          }`}
        >
          {hint}
        </p>
      )}
    </div>
  );
};

const initialFilters = () => ({
  preset: "this_month",
  ...pnlPresetRange("this_month"),
  categoryId: "",
  query: "",
  salesQuery: "",
});

const EXPENSE_PAGE_SIZE = 15;

const formatPct = (val) => (val === null || val === undefined ? "—" : `${val.toFixed(1)}%`);

const FinancialReport = () => {
  const today = todayISODate();
  const { shop } = useActiveShop();
  const [filters, setFilters] = useState(initialFilters);
  const [basis, setBasis] = useState(PNL_BASIS.CASH);
  const [granularity, setGranularity] = useState("daily");
  const [salesOpen, setSalesOpen] = useState(false);
  const [expensesOpen, setExpensesOpen] = useState(false);
  const [expensePage, setExpensePage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);

  const { from, to } = filters;

  const {
    closedSales: windowRaw,
    isLoading: windowLoading,
    error: windowError,
  } = useClosedSalesWindow(from, to);

  const {
    openSales,
    isLoading: openLoading,
    error: openError,
  } = useOpenSales();

  const {
    expenses: rawExpenses,
    isLoading: expensesLoading,
    error: expensesError,
  } = useExpenses({ from, to });

  const {
    categories,
    isLoading: categoriesLoading,
    error: categoriesError,
  } = useExpenseCategories();

  const isLoading = windowLoading || openLoading || expensesLoading;
  const error = windowError || openError || expensesError || categoriesError;

  const pnl = useMemo(
    () =>
      computePnlReport({
        windowSales: windowRaw,
        openSales,
        expenses: rawExpenses,
        from,
        to,
        basis,
        granularity,
        categoryId: filters.categoryId,
        q: filters.query,
        salesQuery: filters.salesQuery,
      }),
    [
      windowRaw,
      openSales,
      rawExpenses,
      from,
      to,
      basis,
      granularity,
      filters.categoryId,
      filters.query,
      filters.salesQuery,
    ]
  );

  const expenseTotalPages = Math.max(
    1,
    Math.ceil(pnl.filteredExpenses.length / EXPENSE_PAGE_SIZE)
  );

  useEffect(() => {
    setExpensePage((current) => Math.min(current, expenseTotalPages));
  }, [expenseTotalPages]);

  const pagedExpenses = pnl.filteredExpenses.slice(
    (expensePage - 1) * EXPENSE_PAGE_SIZE,
    expensePage * EXPENSE_PAGE_SIZE
  );

  const setFilterPatch = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setExpensePage(1);
  };

  const applyPreset = (id) => {
    setFilterPatch({ preset: id, ...pnlPresetRange(id) });
  };

  const setDate = (key, value) => {
    setFilterPatch({ preset: "custom", [key]: value });
  };

  const stepRange = (days) => {
    const next = shiftRange(from, to, days);
    setFilterPatch({ ...next, preset: matchPnlPreset(next.from, next.to) });
  };

  const resetFilters = () => {
    setFilters(initialFilters());
    setBasis(PNL_BASIS.CASH);
    setExpensePage(1);
  };

  const { showSuccess } = useFeedback();

  const handleExportXlsx = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await exportPnlReportXlsx({
        pnl,
        basis,
        from,
        to,
        shop,
        granularity,
        filteredSales: pnl.activeSales,
        filteredExpenses: pnl.filteredExpenses,
      });
      showSuccess("Excel report downloaded.", "Export Complete");
    } catch (err) {
      setExportError(err?.message || "Failed to export P&L report.");
    } finally {
      setExporting(false);
    }
  };

  const tabClass = (active) =>
    `px-4 min-h-11 rounded-md border text-sm font-medium whitespace-nowrap flex-shrink-0 transition-colors ${
      active
        ? "bg-blue-600 border-blue-600 text-white"
        : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
    }`;

  const grossBreakdown =
    pnl.basis === PNL_BASIS.CASH
      ? [
          {
            label: "Booked (written)",
            value: formatCurrency(pnl.bookedTotal),
            sub: `(${pnl.bookedCount})`,
          },
          {
            label: `Outstanding (as of ${formatDayLabel(to)})`,
            value: formatCurrency(pnl.outstandingTotal),
            sub: `(${pnl.outstandingCount})`,
          },
        ]
      : [
          {
            label: "Collected (cash)",
            value: formatCurrency(pnl.collectedTotal),
            sub: `(${pnl.collectedCount})`,
          },
          {
            label: `Outstanding (as of ${formatDayLabel(to)})`,
            value: formatCurrency(pnl.outstandingTotal),
            sub: `(${pnl.outstandingCount})`,
          },
        ];

  const netPositive = pnl.netProfit >= 0;
  const maxCategoryAbs = Math.max(
    1,
    ...pnl.categoryBreakdown.map((row) => Math.abs(row.total))
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100">
            Financial P&amp;L
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">
            Consolidated Gross Sales, Operational Expenses &amp; Net Profit
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="active-basis-badge"
            className={`inline-flex items-center px-3 py-1.5 rounded-full text-xs font-semibold border ${
              pnl.basis === PNL_BASIS.CASH
                ? "bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200 border-green-200 dark:border-green-700"
                : "bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border-blue-200 dark:border-blue-700"
            }`}
          >
            {pnl.basisLabel}
          </span>
          <button
            type="button"
            onClick={handleExportXlsx}
            disabled={isLoading || Boolean(error) || exporting}
            className="inline-flex items-center justify-center gap-2 px-4 min-h-11 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors"
          >
            <Download size={16} aria-hidden="true" />
            {exporting ? "Exporting…" : "Export XLSX"}
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className={`${alertClass} mb-4`}>
          {exportError}
        </p>
      )}

      {/* ── Toolbar ── */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 mb-6 transition-colors space-y-4">
        <div
          role="tablist"
          aria-label="P&L date range"
          className="flex gap-2 overflow-x-auto scrollbar-hide -mx-1 px-1"
        >
          {PNL_DATE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="tab"
              aria-selected={filters.preset === preset.id}
              onClick={() => applyPreset(preset.id)}
              className={tabClass(filters.preset === preset.id)}
            >
              {preset.label}
            </button>
          ))}
          <span
            role="tab"
            aria-selected={filters.preset === "custom"}
            className={`${tabClass(filters.preset === "custom")} cursor-default flex items-center`}
          >
            Custom Range
          </span>
        </div>

        <RangeStepper from={from} to={to} onStep={stepRange} />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className={labelClass} htmlFor="pnl-from">
              From
            </label>
            <input
              id="pnl-from"
              type="date"
              value={from}
              max={to || today}
              onChange={(e) => e.target.value && setDate("from", e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="pnl-to">
              To
            </label>
            <input
              id="pnl-to"
              type="date"
              value={to}
              min={from}
              onChange={(e) => e.target.value && setDate("to", e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="pnl-category">
              Expense Category
            </label>
            <Select
              id="pnl-category"
              value={filters.categoryId}
              disabled={categoriesLoading}
              onChange={(e) => setFilterPatch({ categoryId: e.target.value })}
            >
              <option value="">All Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={String(cat.id)}>
                  {cat.name}
                  {cat.is_active === false ? " (Inactive)" : ""}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <span className={labelClass}>Gross Sales Basis</span>
            <div
              role="group"
              aria-label="Gross Sales Basis"
              className="grid grid-cols-2 gap-1.5"
            >
              <button
                type="button"
                aria-pressed={basis === PNL_BASIS.CASH}
                onClick={() => setBasis(PNL_BASIS.CASH)}
                className={`min-h-11 px-2.5 rounded-md border text-xs sm:text-sm font-medium transition-colors ${
                  basis === PNL_BASIS.CASH
                    ? "bg-green-600 border-green-600 text-white"
                    : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                }`}
              >
                Cash (Collected)
              </button>
              <button
                type="button"
                aria-pressed={basis === PNL_BASIS.ACCRUAL}
                onClick={() => setBasis(PNL_BASIS.ACCRUAL)}
                className={`min-h-11 px-2.5 rounded-md border text-xs sm:text-sm font-medium transition-colors ${
                  basis === PNL_BASIS.ACCRUAL
                    ? "bg-blue-600 border-blue-600 text-white"
                    : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                }`}
              >
                Accrual (Booked)
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <SearchInput
            value={filters.query}
            onChange={(query) => setFilterPatch({ query })}
            placeholder="Search expense category or notes…"
            ariaLabel="Search expenses"
            className="flex-1"
          />

          <button
            type="button"
            onClick={resetFilters}
            className="flex items-center justify-center gap-1.5 px-4 min-h-11 rounded-md bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 hover:bg-gray-300 dark:hover:bg-gray-600 text-sm font-medium transition-colors"
          >
            <X size={16} aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {isLoading ? (
        <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
          Loading financial report…
        </p>
      ) : error ? (
        <p role="alert" className={alertClass}>
          {error}
        </p>
      ) : (
        <div className="space-y-6">
          {/* ── 4 KPI Tiles ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <PnlKpiTile
              label="Gross Sales"
              value={formatCurrency(pnl.grossSales)}
              sub={`${pnl.grossCount} ${pnl.basis === PNL_BASIS.CASH ? "paid" : "opened"} · ${pnl.basisLabel}`}
              icon={Banknote}
              accent={pnl.basis === PNL_BASIS.CASH ? "green" : "blue"}
              breakdown={grossBreakdown}
              hint={
                pnl.basis === PNL_BASIS.CASH
                  ? "Collected sales (paid_at in range)"
                  : "Booked sales (created_at in range)"
              }
            />

            <PnlKpiTile
              label="Total Expenses"
              value={formatSignedCurrency(pnl.totalExpenses)}
              sub={`${pnl.expenseCount} ${pnl.expenseCount === 1 ? "entry" : "entries"}`}
              icon={Receipt}
              accent="amber"
              breakdown={[
                {
                  label: "Regular expenses",
                  value: formatSignedCurrency(pnl.regularExpensesTotal),
                  sub: `(${pnl.regularExpensesCount})`,
                },
                {
                  label: "Adjustments / Reversals",
                  value: formatSignedCurrency(pnl.adjustmentExpensesTotal),
                  sub: `(${pnl.adjustmentExpensesCount})`,
                },
              ]}
              hint="Active expenses dated in range (includes reversals)"
            />

            <PnlKpiTile
              label="Net Profit / (Loss)"
              value={formatSignedCurrency(pnl.netProfit)}
              sub="Gross − Total Expenses"
              icon={netPositive ? TrendingUp : TrendingDown}
              accent={netPositive ? "green" : "red"}
              hint={pnl.basisLabel}
            />

            <PnlKpiTile
              label="Net Margin %"
              value={formatPct(pnl.netMarginPct)}
              sub="Net Profit ÷ Gross Sales"
              icon={Percent}
              accent={
                pnl.netMarginPct === null
                  ? "indigo"
                  : pnl.netMarginPct >= 0
                  ? "green"
                  : "red"
              }
              hint={
                pnl.grossSales === 0
                  ? `No gross sales in range · ${pnl.basisLabel}`
                  : pnl.basisLabel
              }
            />
          </div>

          {/* ── Gross vs. Expense vs. Net Trend Chart ── */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
                  Gross vs. Expenses vs. Net ({granularity})
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  {pnl.basisLabel} · Net = Gross Sales − Total Expenses
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Chart granularity"
                className="flex gap-2 overflow-x-auto scrollbar-hide -mx-1 px-1"
              >
                {GRANULARITIES.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="tab"
                    aria-selected={granularity === option.id}
                    onClick={() => setGranularity(option.id)}
                    className={tabClass(granularity === option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {pnl.trend.length === 0 ? (
              <p className="text-gray-500 dark:text-gray-400 text-center italic py-10">
                No periods to chart in this range.
              </p>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={pnl.trend}>
                    <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                    <XAxis dataKey="displayPeriod" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} width={70} />
                    <Tooltip content={<ChartTooltip money />} />
                    <Legend />
                    <Bar
                      dataKey="gross"
                      name="Gross Sales"
                      fill="#3B82F6"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="expenses"
                      name="Total Expenses"
                      fill="#F59E0B"
                      radius={[4, 4, 0, 0]}
                    />
                    <Line
                      type="monotone"
                      dataKey="net"
                      name="Net Profit"
                      stroke="#10B981"
                      strokeWidth={3}
                      dot={{ fill: "#10B981", strokeWidth: 2, r: 3 }}
                      activeDot={{ r: 5, stroke: "#10B981", strokeWidth: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* ── Expense Breakdown by Category ── */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors">
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 mb-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
                  Expense Breakdown by Category
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Share of total expenses and {pnl.basisLabel}
                </p>
              </div>
              <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 tabular-nums">
                {pnl.categoryBreakdown.length}{" "}
                {pnl.categoryBreakdown.length === 1 ? "category" : "categories"}
              </span>
            </div>

            {pnl.categoryBreakdown.length === 0 ? (
              <p className="text-gray-500 dark:text-gray-400 text-center italic py-8">
                No expenses recorded for this range and filter.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 dark:border-gray-700">
                      <th
                        scope="col"
                        className="py-2 px-2 text-left font-semibold text-gray-800 dark:text-gray-100"
                      >
                        Category
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-2 text-center font-semibold text-gray-800 dark:text-gray-100"
                      >
                        Count
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-2 text-right font-semibold text-gray-800 dark:text-gray-100"
                      >
                        Total
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-2 text-right font-semibold text-gray-800 dark:text-gray-100"
                      >
                        % of Expenses
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-2 text-right font-semibold text-gray-800 dark:text-gray-100"
                      >
                        % of Gross
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pnl.categoryBreakdown.map((row) => {
                      const barWidth = Math.min(
                        100,
                        Math.round((Math.abs(row.total) / maxCategoryAbs) * 100)
                      );
                      return (
                        <tr
                          key={row.categoryName}
                          className="border-b border-gray-100 dark:border-gray-700/60"
                        >
                          <td className="py-2.5 px-2 text-gray-800 dark:text-gray-200 min-w-40">
                            <div className="font-medium">{row.categoryName}</div>
                            <div className="w-full h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full mt-1 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  row.total < 0 ? "bg-blue-500" : "bg-amber-500"
                                }`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-center text-gray-700 dark:text-gray-300 tabular-nums">
                            {row.count}
                          </td>
                          <td className="py-2.5 px-2 text-right font-medium text-gray-800 dark:text-gray-100 tabular-nums">
                            {formatSignedCurrency(row.total)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-gray-700 dark:text-gray-300 tabular-nums">
                            {formatPct(row.pctOfExpenses)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-gray-700 dark:text-gray-300 tabular-nums">
                            {formatPct(row.pctOfGross)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-300 dark:border-gray-600">
                      <td className="py-2.5 px-2 font-bold text-gray-800 dark:text-gray-100">
                        Total
                      </td>
                      <td className="py-2.5 px-2 text-center font-bold text-gray-800 dark:text-gray-100 tabular-nums">
                        {pnl.expenseCount}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-gray-800 dark:text-gray-100 tabular-nums">
                        {formatSignedCurrency(pnl.totalExpenses)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-gray-800 dark:text-gray-100 tabular-nums">
                        {pnl.totalExpenses === 0 ? "—" : "100.0%"}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-gray-800 dark:text-gray-100 tabular-nums">
                        {pnl.grossSales === 0
                          ? "—"
                          : formatPct((pnl.totalExpenses / pnl.grossSales) * 100)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* ── Collapsible Sales in Period ── */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm transition-colors">
            <button
              type="button"
              onClick={() => setSalesOpen((o) => !o)}
              aria-expanded={salesOpen}
              className="w-full flex items-center justify-between px-4 sm:px-6 py-4 text-left"
            >
              <div>
                <span className="font-semibold text-gray-800 dark:text-gray-100">
                  Sales in Period ({pnl.activeSales.length})
                </span>
                <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
                  {pnl.basisLabel} · {formatCurrency(pnl.grossSales)}
                </span>
              </div>
              <ChevronDown
                size={20}
                aria-hidden="true"
                className={`text-gray-500 dark:text-gray-400 transition-transform duration-200 ${
                  salesOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {salesOpen && (
              <div className="px-4 sm:px-6 pb-6 space-y-4">
                <SearchInput
                  value={filters.salesQuery}
                  onChange={(salesQuery) => setFilterPatch({ salesQuery })}
                  placeholder="Search sales by invoice, customer, item, or payment…"
                  ariaLabel="Search sales in period"
                />
                <ReportSalesList
                  title={
                    pnl.basis === PNL_BASIS.CASH
                      ? "Collected Sales (Paid in Range)"
                      : "Booked Sales (Opened in Range)"
                  }
                  sales={pnl.activeSales}
                  asOf={pnl.rangeEnd}
                  emptyMessage="No sales match this basis and date range."
                />
              </div>
            )}
          </div>

          {/* ── Collapsible Expenses in Period ── */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm transition-colors">
            <button
              type="button"
              onClick={() => setExpensesOpen((o) => !o)}
              aria-expanded={expensesOpen}
              className="w-full flex items-center justify-between px-4 sm:px-6 py-4 text-left"
            >
              <div>
                <span className="font-semibold text-gray-800 dark:text-gray-100">
                  Expenses in Period ({pnl.filteredExpenses.length})
                </span>
                <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
                  {formatSignedCurrency(pnl.totalExpenses)}
                </span>
              </div>
              <ChevronDown
                size={20}
                aria-hidden="true"
                className={`text-gray-500 dark:text-gray-400 transition-transform duration-200 ${
                  expensesOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {expensesOpen && (
              <div className="px-4 sm:px-6 pb-6">
                {pagedExpenses.length === 0 ? (
                  <p className="text-gray-500 dark:text-gray-400 text-center italic py-8">
                    No expenses match the selected range and filters.
                  </p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-200 dark:border-gray-700">
                            <th
                              scope="col"
                              className="py-2 px-2 text-left font-semibold text-gray-800 dark:text-gray-100"
                            >
                              Date
                            </th>
                            <th
                              scope="col"
                              className="py-2 px-2 text-left font-semibold text-gray-800 dark:text-gray-100"
                            >
                              Category
                            </th>
                            <th
                              scope="col"
                              className="py-2 px-2 text-left font-semibold text-gray-800 dark:text-gray-100"
                            >
                              Notes
                            </th>
                            <th
                              scope="col"
                              className="py-2 px-2 text-left font-semibold text-gray-800 dark:text-gray-100"
                            >
                              Source
                            </th>
                            <th
                              scope="col"
                              className="py-2 px-2 text-right font-semibold text-gray-800 dark:text-gray-100"
                            >
                              Amount
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {pagedExpenses.map((exp) => {
                            const badge =
                              SOURCE_BADGES[exp.source] || SOURCE_BADGES.manual;
                            const isoDay = normalizeExpenseDate(exp.expense_date);
                            return (
                              <tr
                                key={exp.id ?? `${isoDay}-${exp.category_name}-${exp.amount}`}
                                className="border-b border-gray-100 dark:border-gray-700/60"
                              >
                                <td className="py-2.5 px-2 whitespace-nowrap text-gray-700 dark:text-gray-300">
                                  {formatDayLabel(isoDay)}
                                </td>
                                <td className="py-2.5 px-2 font-medium text-gray-800 dark:text-gray-100">
                                  {exp.category_name || "Uncategorized"}
                                </td>
                                <td className="py-2.5 px-2 text-gray-600 dark:text-gray-400 max-w-xs whitespace-pre-line break-words">
                                  {exp.notes || "—"}
                                </td>
                                <td className="py-2.5 px-2 whitespace-nowrap">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-xs font-medium border ${badge.cls}`}
                                    >
                                      {badge.label}
                                    </span>
                                    {exp.is_adjustment && (
                                      <span className="px-2 py-0.5 rounded-full text-xs font-medium border bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 border-amber-200 dark:border-amber-700">
                                        Adjustment
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td
                                  className={`py-2.5 px-2 text-right font-semibold tabular-nums whitespace-nowrap ${
                                    Number(exp.amount) < 0
                                      ? "text-blue-700 dark:text-blue-300"
                                      : "text-gray-800 dark:text-gray-100"
                                  }`}
                                >
                                  {formatSignedCurrency(exp.amount)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <Pagination
                      currentPage={expensePage}
                      totalPages={expenseTotalPages}
                      onPageChange={setExpensePage}
                      totalItems={pnl.filteredExpenses.length}
                      pageSize={EXPENSE_PAGE_SIZE}
                    />
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default FinancialReport;
