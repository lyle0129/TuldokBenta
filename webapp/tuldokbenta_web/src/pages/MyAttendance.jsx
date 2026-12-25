// pages/MyAttendance.jsx
import { useMemo, useState } from "react";
import { Clock } from "lucide-react";
import Pagination from "../components/shared/Pagination";
import { pageSlice } from "../utils/sortRows";
import {
  alertClass,
  inputClass,
  labelClass,
} from "../components/shared/fieldStyles";
import {
  defaultAttendanceRange,
  formatManilaTime,
  useMyAttendance,
} from "../hooks/useAttendance";

const round2 = (n) => Math.round(n * 100) / 100;
const LOGS_PER_PAGE = 20;

const MyAttendance = () => {
  const initialRange = useMemo(() => defaultAttendanceRange(14), []);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [page, setPage] = useState(1);

  const { logs, isLoading, isFetching, error } = useMyAttendance({ from, to });

  const {
    rows: pagedLogs,
    totalPages,
    page: safePage,
  } = pageSlice(logs, page, LOGS_PER_PAGE);

  const totals = useMemo(() => {
    let days = 0;
    let otHours = 0;
    for (const entry of logs) {
      days += Number(entry.day_fraction) || 0;
      otHours += Number(entry.ot_hours) || 0;
    }
    return {
      shifts: logs.length,
      days: round2(days),
      otHours: round2(otHours),
    };
  }, [logs]);

  return (
    <div className="max-w-5xl mx-auto px-2 sm:px-4 py-4 sm:py-6 space-y-5">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
          <Clock
            size={26}
            className="text-blue-600 dark:text-blue-400"
            aria-hidden="true"
          />
          My Attendance
        </h1>
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
          Read-only view of your attendance history across shops. Clock in and out using the shop&apos;s Time Clock.
        </p>
      </div>

      {/* Date Range Filter */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className={labelClass} htmlFor="my-att-from">
            From Date
          </label>
          <input
            id="my-att-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="my-att-to">
            To Date
          </label>
          <input
            id="my-att-to"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          />
        </div>
      </div>

      {/* Summary Strip */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="text-gray-600 dark:text-gray-300">
          Logged shifts:{" "}
          <strong className="text-gray-900 dark:text-gray-100">
            {totals.shifts}
          </strong>
        </span>
        <div className="flex flex-wrap items-center gap-4 text-gray-600 dark:text-gray-300">
          <span>
            Total days:{" "}
            <strong className="text-gray-900 dark:text-gray-100">
              {totals.days}
            </strong>
          </span>
          <span>
            OT hours:{" "}
            <strong className="text-gray-900 dark:text-gray-100">
              {totals.otHours}
            </strong>
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className={alertClass}>
          {error}
        </div>
      )}

      {/* Personal Attendance History (All Shops) */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Attendance History ({logs.length})
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}
        </div>

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading your attendance history…
          </p>
        ) : logs.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            No attendance logs recorded between {from} and {to}.
          </p>
        ) : (
          <>
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {pagedLogs.map((entry) => (
              <li
                key={entry.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-gray-900 dark:text-gray-100">
                      {entry.work_date}
                    </span>
                    {entry.shop_name && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                        {entry.shop_name}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                      {entry.day_fraction}d
                    </span>
                    {entry.ot_hours > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                        {entry.ot_hours}h OT
                      </span>
                    )}
                  </div>
                  {entry.notes && (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {entry.notes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
                  <span>
                    {entry.time_in || entry.time_out
                      ? `${formatManilaTime(entry.time_in)} – ${
                          entry.time_out ? formatManilaTime(entry.time_out) : "Open"
                        }`
                      : "Manual entry"}
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    Break: {entry.break_minutes}m
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400 capitalize">
                    ({entry.source})
                  </span>
                </div>
              </li>
              ))}
            </ul>
            {totalPages > 1 && (
              <div className="px-4 pb-4">
                <Pagination
                  currentPage={safePage}
                  totalPages={totalPages}
                  onPageChange={setPage}
                  totalItems={logs.length}
                  pageSize={LOGS_PER_PAGE}
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default MyAttendance;
