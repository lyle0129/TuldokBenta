// pages/DailyOverview.jsx
import { useMemo, useState } from "react";
import { Banknote, Clock, FileText } from "lucide-react";
import { useOpenSales, useClosedSalesWindow } from "../hooks/useSales";
import { useReportAnalytics } from "../hooks/useReportAnalytics";
import ReportToolbar from "../components/reporting/ReportToolbar";
import ReportSalesList from "../components/reporting/ReportSalesList";
import StatTile from "../components/reporting/StatTile";
import BreakdownPanel from "../components/reporting/BreakdownPanel";
import PaymentBreakdownChart from "../components/charts/PaymentBreakdownChart";
import { filterSales } from "../utils/filterSales";
import { formatCurrency, formatDayLabel } from "../utils/format";
import { presetRange } from "../utils/dateRange";
import { isPaidAsOf } from "../utils/reportMetrics";

const initialFilters = () => ({
  query: "",
  paymentMethod: "all",
  lineType: "all",
});

const Chevron = ({ open }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    className={`h-5 w-5 flex-shrink-0 text-gray-500 dark:text-gray-400 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
    viewBox="0 0 20 20"
    fill="currentColor"
    aria-hidden="true"
  >
    <path
      fillRule="evenodd"
      d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
      clipRule="evenodd"
    />
  </svg>
);

/**
 * Worker Daily Overview (End-of-Day View).
 *
 * Single-day view matching the Reporting layout, hard-locked to Today:
 * - Filter bar (search, payment method, line type) with no date/preset pickers
 * - Top KPI tiles (Collected, Booked, Outstanding)
 * - Payment methods breakdown
 * - Services sold & Items used collapsible tables (open by default)
 * - Booked today & Carried over sales lists (collapsed by default)
 */
const DailyOverview = () => {
  const { from: today } = useMemo(() => presetRange("today"), []);
  const [filters, setFilters] = useState(initialFilters);
  const [bookedOpen, setBookedOpen] = useState(false);
  const [carriedOpen, setCarriedOpen] = useState(false);

  const {
    closedSales: windowRaw,
    isLoading: windowLoading,
    error: windowError,
  } = useClosedSalesWindow(today, today);

  const {
    openSales,
    isLoading: openLoading,
    error: openError,
  } = useOpenSales();

  const isLoading = windowLoading || openLoading;
  const error = windowError || openError;

  const applyFilters = useMemo(() => {
    const { query, paymentMethod, lineType } = filters;
    return (sales) => {
      let result = filterSales(sales, query);

      if (paymentMethod !== "all") {
        result = result.filter((sale) => sale.paid_using === paymentMethod);
      }
      if (lineType !== "all") {
        result = result.filter((sale) =>
          (sale.items || []).some((item) => item.type === lineType)
        );
      }
      return result;
    };
  }, [filters]);

  const windowSales = useMemo(
    () => applyFilters(windowRaw),
    [applyFilters, windowRaw]
  );

  // Unpaid open sales have no payment method, so they respond to text search and line-type only.
  const visibleOpenSales = useMemo(() => {
    let result = filterSales(openSales, filters.query);
    if (filters.lineType !== "all") {
      result = result.filter((sale) =>
        (sale.items || []).some((item) => item.type === filters.lineType)
      );
    }
    return result;
  }, [openSales, filters.query, filters.lineType]);

  const analytics = useReportAnalytics({
    windowSales,
    openSales: visibleOpenSales,
    from: today,
    to: today,
    granularity: "daily",
  });

  const { rangeEnd } = analytics;
  const asOfLabel = `as of ${formatDayLabel(today)}`;
  const countOf = (part) => `(${part.count})`;

  const serviceRows = analytics.lines.services;
  const hasFoldCount = serviceRows.some(
    (row) => row.fold_count !== undefined && row.fold_count !== null
  );
  const serviceColumns = useMemo(() => {
    const cols = [
      { key: "name", label: "Service" },
      { key: "qty", label: "Qty", align: "center", total: true },
    ];
    if (hasFoldCount) {
      cols.push({
        key: "fold_count",
        label: "Folds",
        align: "center",
        total: true,
      });
    }
    cols.push({
      key: "total",
      label: "Revenue",
      align: "right",
      money: true,
      total: true,
    });
    return cols;
  }, [hasFoldCount]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2 mb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100">
            Daily Overview
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Today&apos;s sales, payments, and end-of-day summary
          </p>
        </div>
        <span className="inline-flex items-center self-start sm:self-auto px-3 py-1 rounded-full text-sm font-medium bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
          Today · {formatDayLabel(today)}
        </span>
      </div>

      <ReportToolbar
        lockedDate
        value={filters}
        onChange={setFilters}
        onReset={() => setFilters(initialFilters())}
        sales={windowRaw}
        summary={`${analytics.collected.count} paid · ${formatCurrency(
          analytics.collected.total
        )} collected`}
      />

      {isLoading ? (
        <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
          Loading today&apos;s summary…
        </p>
      ) : error ? (
        <p
          role="alert"
          className="py-10 text-center text-red-700 dark:text-red-300"
        >
          {error}
        </p>
      ) : (
        <div className="space-y-6">
          {/* ── Top KPI Stat Tiles — always visible ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <StatTile
              label="Collected"
              value={formatCurrency(analytics.collected.total)}
              sub={`${analytics.collected.count} ${
                analytics.collected.count === 1 ? "payment" : "payments"
              }`}
              icon={Banknote}
              accent="green"
              breakdown={[
                {
                  label: "from today's bookings",
                  value: formatCurrency(analytics.collected.thisRange.total),
                  sub: countOf(analytics.collected.thisRange),
                },
                {
                  label: "from earlier bookings",
                  value: formatCurrency(analytics.collected.earlier.total),
                  sub: countOf(analytics.collected.earlier),
                },
              ]}
              hint="Money that arrived today"
            />

            <StatTile
              label="Booked"
              value={formatCurrency(analytics.booked.total)}
              sub={`${analytics.booked.count} opened`}
              icon={FileText}
              accent="blue"
              breakdown={[
                {
                  label: "paid",
                  value: formatCurrency(analytics.booked.paid.total),
                  sub: countOf(analytics.booked.paid),
                },
                {
                  label: "still unpaid",
                  value: formatCurrency(analytics.booked.unpaid.total),
                  sub: countOf(analytics.booked.unpaid),
                },
              ]}
              hint={`Business written today · settled ${asOfLabel}`}
            />

            <StatTile
              label="Outstanding"
              value={formatCurrency(analytics.outstanding.total)}
              sub={`${analytics.outstanding.count} unpaid`}
              icon={Clock}
              accent="amber"
              breakdown={[
                {
                  label: "carried in, still owed",
                  value: formatCurrency(analytics.carriedOver.stillOwed.total),
                  sub: countOf(analytics.carriedOver.stillOwed),
                },
                {
                  label: "opened today, unpaid",
                  value: formatCurrency(analytics.booked.unpaid.total),
                  sub: countOf(analytics.booked.unpaid),
                },
              ]}
              hint={`Owed ${asOfLabel}`}
            />
          </div>

          {/* ── Payment Breakdown — always visible ── */}
          <PaymentBreakdownChart paymentMethodBreakdown={analytics.payments} />

          {/* ── Services Sold & Items Used — collapsible dropdowns open by default ── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <BreakdownPanel
              collapsible
              defaultOpen={true}
              title="Services sold"
              subtitle="Booked today, paid or not"
              rows={serviceRows}
              columns={serviceColumns}
              emptyMessage="No services today."
            />

            <BreakdownPanel
              collapsible
              defaultOpen={true}
              title="Items used"
              subtitle="Stock that left the shelf on sales booked today, paid or not"
              rows={analytics.lines.items}
              columns={[
                { key: "name", label: "Item" },
                { key: "qty", label: "Units", align: "center", total: true },
                {
                  key: "total",
                  label: "Revenue",
                  align: "right",
                  money: true,
                  total: true,
                },
              ]}
              emptyMessage="No items today."
              limit={15}
            />
          </div>

          {/* ── Booked today — collapsed by default ── */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm transition-colors">
            <button
              type="button"
              onClick={() => setBookedOpen((o) => !o)}
              aria-expanded={bookedOpen}
              className="w-full flex items-center justify-between px-4 sm:px-6 py-4 text-left"
            >
              <span className="font-semibold text-gray-800 dark:text-gray-100">
                Booked today ({analytics.booked.count})
              </span>
              <Chevron open={bookedOpen} />
            </button>

            {bookedOpen && (
              <div className="px-4 sm:px-6 pb-6">
                <ReportSalesList
                  sales={analytics.booked.sales}
                  asOf={rangeEnd}
                  filters={[
                    { id: "all", label: "All" },
                    {
                      id: "paid",
                      label: "Paid",
                      test: (sale, asOf) => isPaidAsOf(sale, asOf),
                    },
                    {
                      id: "unpaid",
                      label: "Unpaid",
                      test: (sale, asOf) => !isPaidAsOf(sale, asOf),
                    },
                  ]}
                  emptyMessage="Nothing was booked today."
                  noMatchMessage="No bookings match this filter."
                />
              </div>
            )}
          </div>

          {/* ── Carried over from before today — collapsed by default ── */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm transition-colors">
            <button
              type="button"
              onClick={() => setCarriedOpen((o) => !o)}
              aria-expanded={carriedOpen}
              className="w-full flex items-center justify-between px-4 sm:px-6 py-4 text-left"
            >
              <span className="font-semibold text-gray-800 dark:text-gray-100">
                Carried over from before today ({analytics.carriedOver.sales.length})
              </span>
              <Chevron open={carriedOpen} />
            </button>

            {carriedOpen && (
              <div className="px-4 sm:px-6 pb-6">
                <ReportSalesList
                  sales={analytics.carriedOver.sales}
                  asOf={rangeEnd}
                  filters={[
                    { id: "all", label: "All" },
                    {
                      id: "paid",
                      label: "Paid today",
                      test: (sale, asOf) => isPaidAsOf(sale, asOf),
                    },
                    {
                      id: "owed",
                      label: "Still owed",
                      test: (sale, asOf) => !isPaidAsOf(sale, asOf),
                    },
                  ]}
                  emptyMessage="Nothing was owed when today began."
                  noMatchMessage="No carried-over sales match this filter."
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default DailyOverview;
