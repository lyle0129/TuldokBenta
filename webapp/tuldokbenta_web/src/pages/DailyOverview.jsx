// pages/DailyOverview.jsx
import { useMemo, useState } from "react";
import { Banknote, Clock, FileText, Search, X } from "lucide-react";
import { useOpenSales, useClosedSalesWindow } from "../hooks/useSales";
import { usePaymentMethods } from "../hooks/usePaymentMethods";
import { useReportAnalytics } from "../hooks/useReportAnalytics";
import StatTile from "../components/reporting/StatTile";
import BreakdownPanel from "../components/reporting/BreakdownPanel";
import { localRangeBounds, presetRange, toISODate } from "../utils/dateRange";
import { buildMethodLookup, resolveMethod } from "../utils/paymentMethods";
import { filterSales } from "../utils/filterSales";
import {
  formatCurrency,
  formatDateTime,
  formatDayLabel,
  saleTotal,
} from "../utils/format";
import { summarize } from "../utils/reportMetrics";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Calendar-day age label for an open unpaid ticket, relative to today's local date.
 */
const openAgeLabel = (createdAt, todayISO) => {
  if (!createdAt) return "—";
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return "—";
  const createdISO = toISODate(created);
  if (createdISO === todayISO) return "Today";
  const todayMidnight = new Date(`${todayISO}T00:00:00`);
  const createdMidnight = new Date(`${createdISO}T00:00:00`);
  const days = Math.max(
    0,
    Math.round((todayMidnight - createdMidnight) / DAY_MS)
  );
  if (days === 0) return "Today";
  return days === 1 ? "1 day ago" : `${days} days ago`;
};

/**
 * Worker Daily Overview (End-of-Day View).
 *
 * Hard-pinned to Today + all currently open unpaid sales so any shift worker
 * can verify the cash drawer, reconcile open laundry tickets on the rack, and
 * sanity-check today's services/loads without exposing historical reports or P&L.
 */
const DailyOverview = () => {
  const { from: today } = useMemo(() => presetRange("today"), []);
  const [openQuery, setOpenQuery] = useState("");

  const {
    closedSales,
    isLoading: windowLoading,
    error: windowError,
  } = useClosedSalesWindow(today, today);

  const {
    openSales,
    isLoading: openLoading,
    error: openError,
  } = useOpenSales();

  const { paymentMethods } = usePaymentMethods();

  const isLoading = windowLoading || openLoading;
  const error = windowError || openError;

  const analytics = useReportAnalytics({
    windowSales: closedSales,
    openSales,
    from: today,
    to: today,
    granularity: "daily",
  });

  const methodLookup = useMemo(
    () => buildMethodLookup(paymentMethods),
    [paymentMethods]
  );

  const paymentRows = useMemo(
    () =>
      Object.entries(analytics.payments)
        .map(([code, data]) => ({
          code,
          ...resolveMethod(methodLookup, code),
          count: data.count,
          total: data.total,
        }))
        .sort((a, b) => b.total - a.total),
    [analytics.payments, methodLookup]
  );

  const { start: todayStart } = useMemo(
    () => localRangeBounds(today, today),
    [today]
  );

  const openSummary = useMemo(() => summarize(openSales), [openSales]);

  const openSplit = useMemo(() => {
    const openedToday = [];
    const earlier = [];
    for (const sale of openSales) {
      const created = new Date(sale.created_at);
      if (!Number.isNaN(created.getTime()) && created >= todayStart) {
        openedToday.push(sale);
      } else {
        earlier.push(sale);
      }
    }
    return {
      today: summarize(openedToday),
      earlier: summarize(earlier),
    };
  }, [openSales, todayStart]);

  const filteredOpenSales = useMemo(() => {
    const matched = filterSales(openSales, openQuery);
    return [...matched].sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }, [openSales, openQuery]);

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

  const totalServiceLoads = analytics.lines.totals.serviceQty;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2 mb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100">
            Daily Overview
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            End-of-day drawer &amp; open ticket summary
          </p>
        </div>
        <span className="inline-flex items-center self-start sm:self-auto px-3 py-1 rounded-full text-sm font-medium bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
          Today · {formatDayLabel(today)}
        </span>
      </div>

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
          {/* ── Top KPI Row: Collected Today, Booked Today, All Open Sales ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <StatTile
              label="Today's Collected"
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
                  sub: `(${analytics.collected.thisRange.count})`,
                },
                {
                  label: "from earlier bookings",
                  value: formatCurrency(analytics.collected.earlier.total),
                  sub: `(${analytics.collected.earlier.count})`,
                },
              ]}
              hint="Cash drawer total collected today"
            />

            <StatTile
              label="Today's Booked"
              value={formatCurrency(analytics.booked.total)}
              sub={`${analytics.booked.count} opened today`}
              icon={FileText}
              accent="blue"
              breakdown={[
                {
                  label: "Paid today",
                  value: formatCurrency(analytics.booked.paid.total),
                  sub: `(${analytics.booked.paid.count})`,
                },
                {
                  label: "Still unpaid",
                  value: formatCurrency(analytics.booked.unpaid.total),
                  sub: `(${analytics.booked.unpaid.count})`,
                },
              ]}
              hint="Sales opened today, paid or not"
            />

            <StatTile
              label="All Currently Open"
              value={formatCurrency(openSummary.total)}
              sub={`${openSummary.count} open ${
                openSummary.count === 1 ? "ticket" : "tickets"
              }`}
              icon={Clock}
              accent="amber"
              breakdown={[
                {
                  label: "Opened today",
                  value: formatCurrency(openSplit.today.total),
                  sub: `(${openSplit.today.count})`,
                },
                {
                  label: "From earlier days",
                  value: formatCurrency(openSplit.earlier.total),
                  sub: `(${openSplit.earlier.count})`,
                },
              ]}
              hint="All unpaid sales currently on the rack"
            />
          </div>

          {/* ── 1. Today's Collected by Payment Method (Cash Drawer Verification) ── */}
          <section
            aria-labelledby="eod-collected-heading"
            className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors"
          >
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 mb-4">
              <div>
                <h2
                  id="eod-collected-heading"
                  className="text-lg font-semibold text-gray-800 dark:text-gray-100"
                >
                  Today&apos;s Collected by Payment Method
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  Cash drawer verification for all payments received today
                </p>
              </div>
              <p className="text-sm font-semibold text-green-700 dark:text-green-400">
                Total: {formatCurrency(analytics.collected.total)}
              </p>
            </div>

            {paymentRows.length === 0 ? (
              <p className="text-gray-500 dark:text-gray-400 text-center italic py-6">
                No payments collected today.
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
                        Method
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-2 text-center font-semibold text-gray-800 dark:text-gray-100"
                      >
                        Payments
                      </th>
                      <th
                        scope="col"
                        className="py-2 px-2 text-right font-semibold text-gray-800 dark:text-gray-100"
                      >
                        Collected
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {paymentRows.map((row) => (
                      <tr
                        key={row.code || row.label}
                        className="border-b border-gray-100 dark:border-gray-700/60"
                      >
                        <td className="py-2.5 px-2 text-gray-800 dark:text-gray-100 font-medium">
                          <span className="inline-flex items-center gap-2">
                            <row.Icon
                              size={16}
                              aria-hidden="true"
                              className="text-gray-500 dark:text-gray-400 flex-shrink-0"
                            />
                            <span>{row.label}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center text-gray-700 dark:text-gray-300 tabular-nums">
                          {row.count}
                        </td>
                        <td className="py-2.5 px-2 text-right font-semibold text-gray-900 dark:text-gray-100 tabular-nums">
                          {formatCurrency(row.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-300 dark:border-gray-600">
                      <td className="py-2.5 px-2 font-bold text-gray-800 dark:text-gray-100">
                        Total Collected
                      </td>
                      <td className="py-2.5 px-2 text-center font-bold text-gray-800 dark:text-gray-100 tabular-nums">
                        {analytics.collected.count}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-green-700 dark:text-green-400 tabular-nums">
                        {formatCurrency(analytics.collected.total)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          {/* ── 2. All Currently Open (Unpaid) Sales + 3. Services Tally ── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <section
              aria-labelledby="eod-open-sales-heading"
              className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors"
            >
              <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 mb-4">
                <div>
                  <h2
                    id="eod-open-sales-heading"
                    className="text-lg font-semibold text-gray-800 dark:text-gray-100"
                  >
                    All Currently Open (Unpaid) Sales
                  </h2>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    Includes earlier days waiting for pickup or payment
                  </p>
                </div>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  <span className="font-semibold text-gray-800 dark:text-gray-100">
                    {openSummary.count} open
                  </span>{" "}
                  ·{" "}
                  <span className="font-semibold text-amber-700 dark:text-amber-400">
                    {formatCurrency(openSummary.total)}
                  </span>
                </p>
              </div>

              <div className="relative mb-4">
                <Search
                  size={16}
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                />
                <input
                  type="search"
                  value={openQuery}
                  onChange={(e) => setOpenQuery(e.target.value)}
                  placeholder="Search invoice #, customer, or item…"
                  aria-label="Search open sales"
                  className="w-full min-h-11 pl-9 pr-9 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-sm text-gray-800 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {openQuery && (
                  <button
                    type="button"
                    onClick={() => setOpenQuery("")}
                    aria-label="Clear open sales search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {filteredOpenSales.length === 0 ? (
                <p className="text-gray-500 dark:text-gray-400 text-center italic py-8">
                  {openSales.length === 0
                    ? "No open unpaid sales in the shop."
                    : "No open sales match your search."}
                </p>
              ) : (
                <ul className="space-y-2.5 max-h-[28rem] overflow-y-auto pr-1">
                  {filteredOpenSales.map((sale) => {
                    const age = openAgeLabel(sale.created_at, today);
                    const isEarlier = age !== "Today" && age !== "—";
                    return (
                      <li
                        key={sale.id ?? sale.invoice_number}
                        className="border border-amber-200 dark:border-amber-800/70 rounded-lg p-3 bg-amber-50/40 dark:bg-gray-900/40"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-gray-900 dark:text-gray-100">
                                {sale.invoice_number}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                                  isEarlier
                                    ? "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200"
                                    : "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200"
                                }`}
                              >
                                {age}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mt-0.5 truncate">
                              {sale.customer_name || "Walk-in / No name"}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                              Opened {formatDateTime(sale.created_at)}
                            </p>
                          </div>

                          <span className="font-bold text-gray-900 dark:text-gray-100 tabular-nums flex-shrink-0">
                            {formatCurrency(saleTotal(sale))}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* ── 4. Today's Services & Loads Tally ── */}
            <BreakdownPanel
              title="Today's Services & Loads"
              subtitle={`${totalServiceLoads} ${
                totalServiceLoads === 1 ? "load/service" : "loads/services"
              } booked today (paid or unpaid)`}
              rows={serviceRows}
              columns={serviceColumns}
              emptyMessage="No services booked today."
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default DailyOverview;
