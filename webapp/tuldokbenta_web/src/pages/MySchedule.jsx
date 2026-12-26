// pages/MySchedule.jsx
import { useMemo, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import Modal from "../components/shared/Modal";
import { alertClass, cancelButtonClass } from "../components/shared/fieldStyles";
import {
  buildMonthDays,
  currentMonthString,
  formatMonthHeading,
  formatTimeRange,
  shiftMonth,
  todayIsoString,
  useMySchedules,
} from "../hooks/useSchedules";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_MOBILE_DOTS = 3;

const shiftDotClass = (label) => {
  switch ((label || "").toLowerCase()) {
    case "full day":
      return "bg-blue-500";
    case "half day":
      return "bg-yellow-500";
    case "opening":
      return "bg-green-500";
    case "closing":
      return "bg-purple-500";
    case "off":
      return "bg-gray-400 dark:bg-gray-500";
    default:
      return "bg-indigo-500";
  }
};

const shiftPillClass = (label) => {
  switch ((label || "").toLowerCase()) {
    case "full day":
      return "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200";
    case "half day":
      return "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/60 dark:text-yellow-200";
    case "opening":
      return "bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200";
    case "closing":
      return "bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200";
    case "off":
      return "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300";
    default:
      return "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200";
  }
};

const MySchedule = () => {
  const [month, setMonth] = useState(() => currentMonthString());
  const [detailDate, setDetailDate] = useState(null);
  const today = useMemo(() => todayIsoString(), []);
  const days = useMemo(() => buildMonthDays(month), [month]);
  const { schedules, isLoading, error } = useMySchedules(month);

  const scheduleByDate = useMemo(() => {
    const map = new Map();
    for (const item of schedules) {
      const list = map.get(item.duty_date) ?? [];
      list.push(item);
      map.set(item.duty_date, list);
    }
    return map;
  }, [schedules]);

  const leadingBlanks = useMemo(() => {
    if (days.length === 0) return 0;
    return days[0].weekdayIndex;
  }, [days]);

  const workingShiftsCount = useMemo(
    () =>
      schedules.filter((s) => (s.shift_label || "").toLowerCase() !== "off")
        .length,
    [schedules]
  );

  const handleMonthChange = (nextMonth) => {
    if (!nextMonth || !/^\d{4}-\d{2}$/.test(nextMonth)) return;
    setDetailDate(null);
    setMonth(nextMonth);
  };

  const detailDay = detailDate
    ? days.find((d) => d.date === detailDate) ?? null
    : null;
  const detailEntries = detailDate ? (scheduleByDate.get(detailDate) ?? []) : [];

  return (
    <div className="max-w-5xl mx-auto px-2 sm:px-4 py-4 sm:py-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <Calendar size={26} className="text-blue-600 dark:text-blue-400" aria-hidden="true" />
            My Schedule
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
            Read-only view of your assigned duty shifts across shops.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleMonthChange(shiftMonth(month, -1))}
            aria-label="Previous month"
            className="min-h-11 px-3 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1 text-sm font-medium"
          >
            <ChevronLeft size={16} aria-hidden="true" />
            Prev
          </button>

          <input
            type="month"
            aria-label="Schedule month"
            value={month}
            onChange={(e) => handleMonthChange(e.target.value)}
            className="min-h-11 px-3 py-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 text-sm font-medium"
          />

          <button
            type="button"
            onClick={() => handleMonthChange(shiftMonth(month, 1))}
            aria-label="Next month"
            className="min-h-11 px-3 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1 text-sm font-medium"
          >
            Next
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className={alertClass}>
          {error}
        </div>
      )}

      {/* Summary strip */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
        <span className="font-semibold text-gray-800 dark:text-gray-100">
          {formatMonthHeading(month)}
        </span>
        <span className="text-sm text-gray-600 dark:text-gray-300">
          Assigned duty days:{" "}
          <strong className="text-gray-900 dark:text-gray-100">
            {workingShiftsCount}
          </strong>
        </span>
      </div>

      {isLoading ? (
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-8 text-center text-gray-500 dark:text-gray-400 animate-pulse">
          Loading your duty schedule…
        </div>
      ) : (
        <>
          {/* Calendar Grid (desktop/tablet) */}
          <div className="hidden md:block bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
            <div className="grid grid-cols-7 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/70">
              {WEEKDAY_HEADERS.map((weekday) => (
                <div
                  key={weekday}
                  className="px-3 py-2 text-xs font-semibold text-center text-gray-600 dark:text-gray-300"
                >
                  {weekday}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {Array.from({ length: leadingBlanks }).map((_, idx) => (
                <div
                  key={`blank-${idx}`}
                  className="min-h-24 border-b border-r border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/30"
                />
              ))}

              {days.map((day) => {
                const dayEntries = scheduleByDate.get(day.date) ?? [];
                const isToday = day.date === today;

                return (
                  <div
                    key={day.date}
                    className={`min-h-24 p-2 border-b border-r border-gray-200 dark:border-gray-700 flex flex-col gap-1 ${
                      isToday
                        ? "bg-blue-50/70 dark:bg-blue-950/30"
                        : day.isWeekend
                          ? "bg-gray-50/70 dark:bg-gray-900/30"
                          : ""
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-xs font-semibold ${
                          isToday
                            ? "px-1.5 py-0.5 rounded bg-blue-600 text-white"
                            : "text-gray-700 dark:text-gray-200"
                        }`}
                      >
                        {day.day}
                      </span>
                    </div>

                    {dayEntries.map((entry) => {
                      const timeRange = formatTimeRange(
                        entry.start_time,
                        entry.end_time
                      );
                      return (
                        <div
                          key={entry.id ?? `${entry.shop_id}:${entry.duty_date}`}
                          className="mt-1 space-y-1 border-l-2 border-blue-200 dark:border-blue-800 pl-1.5"
                        >
                          {entry.shop_name && (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-[10px] font-medium text-gray-700 dark:text-gray-200">
                              {entry.shop_name}
                            </span>
                          )}
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${shiftPillClass(
                              entry.shift_label
                            )}`}
                          >
                            {entry.shift_label}
                          </span>
                          {timeRange && (
                            <div className="text-[11px] text-gray-600 dark:text-gray-300 flex items-center gap-1">
                              <Clock size={11} aria-hidden="true" />
                              <span>{timeRange}</span>
                            </div>
                          )}
                          {entry.notes && (
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-2">
                              {entry.notes}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile compact 7-column calendar grid */}
          <div
            data-testid="my-schedule-mobile-grid"
            className="md:hidden bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden"
          >
            <div className="grid grid-cols-7 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/70">
              {WEEKDAY_HEADERS.map((weekday) => (
                <div
                  key={weekday}
                  className="py-2 text-[11px] font-semibold text-center uppercase tracking-wide text-gray-600 dark:text-gray-300"
                >
                  {weekday}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {Array.from({ length: leadingBlanks }).map((_, idx) => (
                <div
                  key={`mobile-blank-${idx}`}
                  className="min-h-14 border-b border-r border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/30"
                />
              ))}

              {days.map((day) => {
                const dayEntries = scheduleByDate.get(day.date) ?? [];
                const isToday = day.date === today;
                const visibleDots = dayEntries.slice(0, MAX_MOBILE_DOTS);
                const overflowCount = dayEntries.length - visibleDots.length;

                return (
                  <button
                    key={day.date}
                    type="button"
                    data-date={day.date}
                    onClick={() => setDetailDate(day.date)}
                    aria-label={`View schedule on ${day.date}`}
                    className={`min-h-14 p-1.5 border-b border-r border-gray-200 dark:border-gray-700 flex flex-col items-center justify-between gap-1 transition-colors hover:bg-blue-50/50 dark:hover:bg-blue-950/30 active:bg-blue-100/70 dark:active:bg-blue-900/40 ${
                      isToday
                        ? "bg-blue-50/70 dark:bg-blue-950/30"
                        : day.isWeekend
                          ? "bg-gray-50/70 dark:bg-gray-900/30"
                          : "bg-white dark:bg-gray-800"
                    }`}
                  >
                    <span
                      className={`text-xs font-semibold leading-none ${
                        isToday
                          ? "px-1.5 py-0.5 rounded bg-blue-600 text-white"
                          : "text-gray-700 dark:text-gray-200"
                      }`}
                    >
                      {day.day}
                    </span>

                    <span className="min-h-3.5 flex items-center justify-center gap-0.5">
                      {visibleDots.map((entry) => (
                        <span
                          key={entry.id ?? `${entry.shop_id}:${entry.duty_date}`}
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${shiftDotClass(
                            entry.shift_label
                          )}`}
                          aria-hidden="true"
                        />
                      ))}
                      {overflowCount > 0 && (
                        <span className="text-[9px] font-bold leading-none text-gray-600 dark:text-gray-300">
                          +{overflowCount}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="px-3 py-2 border-t border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 text-[11px] text-center text-gray-500 dark:text-gray-400">
              Tap any date to view shift details.
            </div>
          </div>

          {/* Shift list (always visible on mobile, summary below calendar on desktop) */}
          <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-5 space-y-3">
            <h2 className="font-semibold text-gray-800 dark:text-gray-100">
              Assigned Shifts ({schedules.length})
            </h2>

            {schedules.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400 italic">
                No shifts scheduled for {formatMonthHeading(month)}.
              </p>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                {schedules.map((entry) => {
                  const timeRange = formatTimeRange(
                    entry.start_time,
                    entry.end_time
                  );
                  return (
                    <li
                      key={entry.id ?? `${entry.shop_id}:${entry.duty_date}`}
                      className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <span className="font-mono text-sm font-semibold text-gray-800 dark:text-gray-100">
                          {entry.duty_date}
                        </span>
                        {entry.shop_name && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                            {entry.shop_name}
                          </span>
                        )}
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${shiftPillClass(
                            entry.shift_label
                          )}`}
                        >
                          {entry.shift_label}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
                        {timeRange && (
                          <span className="flex items-center gap-1">
                            <Clock size={14} aria-hidden="true" />
                            {timeRange}
                          </span>
                        )}
                        {entry.notes && (
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            {entry.notes}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      {/* Read-only Day Detail Modal */}
      <Modal
        open={Boolean(detailDay)}
        onClose={() => setDetailDate(null)}
        title={
          detailDay
            ? `Schedule · ${detailDay.date} (${detailDay.weekdayShort})`
            : "Schedule"
        }
        accent="blue"
        size="md"
        footer={
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setDetailDate(null)}
              className={cancelButtonClass}
            >
              Close
            </button>
          </div>
        }
      >
        <div className="space-y-2.5">
          {detailEntries.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400 italic">
              No shift scheduled for this date.
            </p>
          ) : (
            detailEntries.map((entry) => {
              const timeRange = formatTimeRange(
                entry.start_time,
                entry.end_time
              );
              return (
                <div
                  key={entry.id ?? `${entry.shop_id}:${entry.duty_date}`}
                  className="p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {entry.shop_name && (
                      <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200">
                        {entry.shop_name}
                      </span>
                    )}
                    <span
                      className={`px-2.5 py-0.5 rounded-md text-xs font-semibold ${shiftPillClass(
                        entry.shift_label
                      )}`}
                    >
                      {entry.shift_label}
                    </span>
                  </div>
                  {timeRange && (
                    <div className="text-xs text-gray-600 dark:text-gray-300 flex items-center gap-1.5">
                      <Clock size={13} aria-hidden="true" />
                      <span>{timeRange}</span>
                    </div>
                  )}
                  {entry.notes && (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {entry.notes}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </div>
  );
};

export default MySchedule;
