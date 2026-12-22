// components/attendance/AttendanceCalendar.jsx
import { useMemo, useState } from "react";
import { Clock, Pencil, Plus, Store, Trash2 } from "lucide-react";
import Modal from "../shared/Modal";
import {
  cancelButtonClass,
  rowActionAccents,
  rowActionClass,
  submitButtonClass,
} from "../shared/fieldStyles";
import { formatManilaTime } from "../../hooks/useAttendance";
import { buildMonthDays, formatMonthHeading } from "../../hooks/useSchedules";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_VISIBLE_CHIPS = 4;

const SHOP_PALETTE = [
  {
    chip: "bg-blue-100 text-blue-900 border-blue-200 hover:bg-blue-200/80 dark:bg-blue-900/50 dark:text-blue-100 dark:border-blue-700 dark:hover:bg-blue-900/80",
    dot: "bg-blue-500",
    badge: "bg-blue-200/70 text-blue-900 dark:bg-blue-800/80 dark:text-blue-100",
  },
  {
    chip: "bg-emerald-100 text-emerald-900 border-emerald-200 hover:bg-emerald-200/80 dark:bg-emerald-900/50 dark:text-emerald-100 dark:border-emerald-700 dark:hover:bg-emerald-900/80",
    dot: "bg-emerald-500",
    badge:
      "bg-emerald-200/70 text-emerald-900 dark:bg-emerald-800/80 dark:text-emerald-100",
  },
  {
    chip: "bg-purple-100 text-purple-900 border-purple-200 hover:bg-purple-200/80 dark:bg-purple-900/50 dark:text-purple-100 dark:border-purple-700 dark:hover:bg-purple-900/80",
    dot: "bg-purple-500",
    badge:
      "bg-purple-200/70 text-purple-900 dark:bg-purple-800/80 dark:text-purple-100",
  },
  {
    chip: "bg-amber-100 text-amber-900 border-amber-200 hover:bg-amber-200/80 dark:bg-amber-900/50 dark:text-amber-100 dark:border-amber-700 dark:hover:bg-amber-900/80",
    dot: "bg-amber-500",
    badge:
      "bg-amber-200/70 text-amber-900 dark:bg-amber-800/80 dark:text-amber-100",
  },
  {
    chip: "bg-rose-100 text-rose-900 border-rose-200 hover:bg-rose-200/80 dark:bg-rose-900/50 dark:text-rose-100 dark:border-rose-700 dark:hover:bg-rose-900/80",
    dot: "bg-rose-500",
    badge: "bg-rose-200/70 text-rose-900 dark:bg-rose-800/80 dark:text-rose-100",
  },
  {
    chip: "bg-cyan-100 text-cyan-900 border-cyan-200 hover:bg-cyan-200/80 dark:bg-cyan-900/50 dark:text-cyan-100 dark:border-cyan-700 dark:hover:bg-cyan-900/80",
    dot: "bg-cyan-500",
    badge: "bg-cyan-200/70 text-cyan-900 dark:bg-cyan-800/80 dark:text-cyan-100",
  },
  {
    chip: "bg-indigo-100 text-indigo-900 border-indigo-200 hover:bg-indigo-200/80 dark:bg-indigo-900/50 dark:text-indigo-100 dark:border-indigo-700 dark:hover:bg-indigo-900/80",
    dot: "bg-indigo-500",
    badge:
      "bg-indigo-200/70 text-indigo-900 dark:bg-indigo-800/80 dark:text-indigo-100",
  },
  {
    chip: "bg-teal-100 text-teal-900 border-teal-200 hover:bg-teal-200/80 dark:bg-teal-900/50 dark:text-teal-100 dark:border-teal-700 dark:hover:bg-teal-900/80",
    dot: "bg-teal-500",
    badge: "bg-teal-200/70 text-teal-900 dark:bg-teal-800/80 dark:text-teal-100",
  },
];

const round2 = (n) => {
  const r = Math.round(Number(n) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
};

const shortName = (row) => {
  const full = row.full_name || row.username || `#${row.user_id}`;
  return full.length > 16 ? `${full.slice(0, 15)}…` : full;
};

const shopTag = (name) => {
  if (!name) return "";
  return name.length > 10 ? `${name.slice(0, 9)}…` : name;
};

const statusChipClass = (row) => {
  const isOpen = Boolean(row.time_in && !row.time_out);
  if (isOpen) {
    return "bg-emerald-100 text-emerald-900 border-emerald-200 hover:bg-emerald-200/80 dark:bg-emerald-900/50 dark:text-emerald-100 dark:border-emerald-700 dark:hover:bg-emerald-900/80";
  }
  const fraction = Number(row.day_fraction);
  if (fraction <= 0) {
    return "bg-gray-100 text-gray-700 border-gray-200 hover:bg-gray-200/80 dark:bg-gray-700/70 dark:text-gray-200 dark:border-gray-600 dark:hover:bg-gray-700";
  }
  if (fraction < 1) {
    return "bg-amber-100 text-amber-900 border-amber-200 hover:bg-amber-200/80 dark:bg-amber-900/50 dark:text-amber-100 dark:border-amber-700 dark:hover:bg-amber-900/80";
  }
  return "bg-blue-100 text-blue-900 border-blue-200 hover:bg-blue-200/80 dark:bg-blue-900/50 dark:text-blue-100 dark:border-blue-700 dark:hover:bg-blue-900/80";
};

const AttendanceCalendar = ({
  month,
  today,
  calendarMode,
  logs = [],
  shops = [],
  dailyFolds = {},
  dailyFoldsByShop = {},
  selectedShopId = "",
  hasFoldServices = true,
  isLoading = false,
  isFetching = false,
  onEditLog,
  onDeleteLog,
  onAddForDate,
}) => {
  const [detailDate, setDetailDate] = useState(null);

  const days = useMemo(() => buildMonthDays(month), [month]);
  const leadingBlanks = days.length > 0 ? days[0].weekdayIndex : 0;

  const sortedShops = useMemo(
    () =>
      [...shops].sort((a, b) =>
        (a.name || "").localeCompare(b.name || "") || Number(a.id) - Number(b.id)
      ),
    [shops]
  );

  const shopColorById = useMemo(() => {
    const map = new Map();
    sortedShops.forEach((shop, idx) => {
      map.set(Number(shop.id), SHOP_PALETTE[idx % SHOP_PALETTE.length]);
    });
    return map;
  }, [sortedShops]);

  const colorForShop = (shopId) => {
    const numericId = Number(shopId) || 0;
    return (
      shopColorById.get(numericId) ??
      SHOP_PALETTE[Math.abs(numericId) % SHOP_PALETTE.length]
    );
  };

  const shopNameById = useMemo(() => {
    const map = new Map();
    for (const shop of sortedShops) {
      map.set(Number(shop.id), shop.name);
    }
    return map;
  }, [sortedShops]);

  const logsByDate = useMemo(() => {
    const map = new Map();
    for (const row of logs) {
      const list = map.get(row.work_date) ?? [];
      list.push(row);
      map.set(row.work_date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const shopCmp = (a.shop_name || "").localeCompare(b.shop_name || "");
        if (shopCmp !== 0) return shopCmp;
        const nameA = a.full_name || a.username || "";
        const nameB = b.full_name || b.username || "";
        return nameA.localeCompare(nameB);
      });
    }
    return map;
  }, [logs]);

  const summary = useMemo(() => {
    let totalDays = 0;
    let totalOtHours = 0;
    let totalFolds = 0;
    const shopsSeen = new Set();

    for (const row of logs) {
      totalDays += Number(row.day_fraction) || 0;
      totalOtHours += Number(row.ot_hours) || 0;
      totalFolds += Number(row.effective_fold_share) || 0;
      if (row.shop_id !== null && row.shop_id !== undefined) {
        shopsSeen.add(Number(row.shop_id));
      }
    }

    return {
      shiftCount: logs.length,
      totalDays: round2(totalDays),
      totalOtHours: round2(totalOtHours),
      totalFolds: round2(totalFolds),
      shopCount: shopsSeen.size,
    };
  }, [logs]);

  const detailEntries = detailDate ? (logsByDate.get(detailDate) ?? []) : [];

  const agendaDays = useMemo(
    () =>
      days
        .map((day) => ({
          ...day,
          entries: logsByDate.get(day.date) ?? [],
        }))
        .filter((day) => day.entries.length > 0),
    [days, logsByDate]
  );

  const showShopLegend =
    (calendarMode === "collective" || calendarMode === "employee") &&
    sortedShops.length > 1;

  const showFoldsTotal = hasFoldServices || summary.totalFolds > 0;

  return (
    <div className="space-y-4">
      {/* Monthly summary strip */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
            {formatMonthHeading(month)}
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
          <span className="px-2.5 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium">
            Shifts:{" "}
            <strong className="text-gray-900 dark:text-gray-100">
              {summary.shiftCount}
            </strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200 font-medium">
            Total Days:{" "}
            <strong>{summary.totalDays}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-200 font-medium">
            OT Hours:{" "}
            <strong>{summary.totalOtHours}h</strong>
          </span>
          {showFoldsTotal && (
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-200 font-medium">
              Folds:{" "}
              <strong>{summary.totalFolds}</strong>
            </span>
          )}
          {calendarMode === "employee" && summary.shopCount > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-purple-50 dark:bg-purple-900/40 text-purple-800 dark:text-purple-200 font-medium">
              Shops:{" "}
              <strong>{summary.shopCount}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Shop Color Legend */}
      {showShopLegend && (
        <div
          aria-label="Shop color legend"
          className="flex flex-wrap items-center gap-2 px-1"
        >
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 flex items-center gap-1 mr-1">
            <Store size={13} aria-hidden="true" />
            Shops:
          </span>
          {sortedShops.map((shop) => {
            const palette = colorForShop(shop.id);
            return (
              <span
                key={shop.id}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200"
              >
                <span
                  className={`w-2 h-2 rounded-full ${palette.dot}`}
                  aria-hidden="true"
                />
                {shop.name}
              </span>
            );
          })}
        </div>
      )}

      {isLoading ? (
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm py-12 text-center text-gray-500 dark:text-gray-400 animate-pulse">
          Loading attendance calendar…
        </div>
      ) : (
        <>
          {/* Desktop/Tablet 7-column Sun–Sat grid */}
          <div
            data-testid="attendance-calendar-grid"
            className="hidden md:block bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden"
          >
            <div className="grid grid-cols-7 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/70">
              {WEEKDAY_HEADERS.map((weekday) => (
                <div
                  key={weekday}
                  className="px-3 py-2 text-xs font-semibold text-center uppercase tracking-wider text-gray-600 dark:text-gray-300"
                >
                  {weekday}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7">
              {Array.from({ length: leadingBlanks }).map((_, idx) => (
                <div
                  key={`blank-${idx}`}
                  className="min-h-28 border-b border-r border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/30"
                />
              ))}

              {days.map((day) => {
                const dayEntries = logsByDate.get(day.date) ?? [];
                const isToday = day.date === today;
                const visibleEntries = dayEntries.slice(0, MAX_VISIBLE_CHIPS);
                const overflowCount = dayEntries.length - visibleEntries.length;

                const shopDayFoldInfo =
                  calendarMode === "shop" && selectedShopId
                    ? dailyFoldsByShop[`${selectedShopId}:${day.date}`] ??
                      dailyFolds[day.date]
                    : null;
                const dayFolds = Number(shopDayFoldInfo?.shop_day_folds) || 0;

                return (
                  <div
                    key={day.date}
                    data-date={day.date}
                    className={`min-h-28 p-2 border-b border-r border-gray-200 dark:border-gray-700 flex flex-col gap-1.5 ${
                      isToday
                        ? "bg-blue-50/70 dark:bg-blue-950/30"
                        : day.isWeekend
                          ? "bg-gray-50/70 dark:bg-gray-900/30"
                          : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        <span
                          className={`text-xs font-semibold leading-none ${
                            isToday
                              ? "px-1.5 py-0.5 rounded bg-blue-600 text-white"
                              : "text-gray-700 dark:text-gray-200"
                          }`}
                        >
                          {day.day}
                        </span>
                        {calendarMode === "shop" && dayFolds > 0 && (
                          <span
                            title={`${dayFolds} shop folds`}
                            className="px-1 py-0.5 rounded text-[10px] font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                          >
                            {dayFolds}f
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => onAddForDate?.(day.date)}
                        aria-label={`Log attendance on ${day.date}`}
                        title={`Log attendance on ${day.date}`}
                        className="w-6 h-6 rounded flex items-center justify-center text-gray-400 hover:text-blue-600 hover:bg-blue-100/70 dark:text-gray-500 dark:hover:text-blue-300 dark:hover:bg-blue-900/50 transition"
                      >
                        <Plus size={14} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex flex-col gap-1">
                      {visibleEntries.map((row) => {
                        const isOpen = Boolean(row.time_in && !row.time_out);
                        const shopLabel =
                          row.shop_name || shopNameById.get(Number(row.shop_id)) || "";
                        const displayName =
                          row.full_name || row.username || `#${row.user_id}`;
                        const shopPalette = colorForShop(row.shop_id);

                        if (calendarMode === "employee") {
                          return (
                            <button
                              key={row.id}
                              type="button"
                              onClick={() => onEditLog?.(row)}
                              aria-label={`Edit attendance for ${displayName} at ${shopLabel || "shop"} on ${row.work_date}`}
                              className={`w-full text-left rounded-md border px-1.5 py-1 text-[11px] transition ${shopPalette.chip}`}
                            >
                              {shopLabel && (
                                <div className="font-semibold truncate">
                                  {shopLabel}
                                </div>
                              )}
                              <div className="flex items-center gap-1 opacity-90 truncate">
                                {row.time_in || row.time_out ? (
                                  <>
                                    <Clock size={10} className="shrink-0" aria-hidden="true" />
                                    <span className="truncate">
                                      {formatManilaTime(row.time_in)}–
                                      {row.time_out ? formatManilaTime(row.time_out) : "Open"}
                                    </span>
                                  </>
                                ) : (
                                  <span>Manual</span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-1.5 font-semibold mt-0.5">
                                <span>{row.day_fraction}d</span>
                                {Number(row.ot_hours) > 0 && (
                                  <span>+{row.ot_hours}h</span>
                                )}
                                {showFoldsTotal && Number(row.effective_fold_share) > 0 && (
                                  <span className="opacity-80">
                                    {row.effective_fold_share}f
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        }

                        const chipClass =
                          calendarMode === "shop"
                            ? statusChipClass(row)
                            : shopPalette.chip;

                        return (
                          <button
                            key={row.id}
                            type="button"
                            onClick={() => onEditLog?.(row)}
                            aria-label={`Edit attendance for ${displayName} at ${shopLabel || "shop"} on ${row.work_date}`}
                            className={`w-full text-left rounded border px-1.5 py-1 text-[11px] leading-tight transition flex flex-col gap-0.5 ${chipClass}`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-semibold truncate">
                                {shortName(row)}
                              </span>
                              <span className="shrink-0 font-bold">
                                {isOpen ? "Open" : `${row.day_fraction}d`}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[10px] opacity-90">
                              {calendarMode === "collective" && shopLabel ? (
                                <span className={`px-1 rounded truncate ${shopPalette.badge}`}>
                                  {shopTag(shopLabel)}
                                </span>
                              ) : (
                                <span className="truncate">
                                  {row.time_in ? formatManilaTime(row.time_in) : "Manual"}
                                </span>
                              )}
                              {Number(row.ot_hours) > 0 && (
                                <span className="shrink-0 font-semibold">
                                  +{row.ot_hours}h
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}

                      {overflowCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setDetailDate(day.date)}
                          className="w-full text-center rounded px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-900/30 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition"
                        >
                          +{overflowCount} more
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile Agenda List */}
          <div className="md:hidden space-y-3">
            {agendaDays.length === 0 ? (
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-6 text-center text-sm text-gray-500 dark:text-gray-400 italic">
                No attendance logs found for {formatMonthHeading(month)}.
              </div>
            ) : (
              agendaDays.map((day) => (
                <div
                  key={day.date}
                  className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/70 flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-gray-800 dark:text-gray-100">
                      {day.date} ({day.weekdayShort})
                    </span>
                    <button
                      type="button"
                      onClick={() => onAddForDate?.(day.date)}
                      className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                    >
                      <Plus size={14} aria-hidden="true" />
                      Log
                    </button>
                  </div>

                  <div className="divide-y divide-gray-200 dark:divide-gray-700">
                    {day.entries.map((row) => {
                      const displayName =
                        row.full_name || row.username || `#${row.user_id}`;
                      const shopLabel =
                        row.shop_name || shopNameById.get(Number(row.shop_id)) || "";
                      const palette = colorForShop(row.shop_id);

                      return (
                        <div key={row.id} className="p-3.5 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-semibold text-gray-900 dark:text-gray-100">
                                {displayName}
                              </div>
                              {shopLabel && (
                                <span
                                  className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium ${palette.badge}`}
                                >
                                  {shopLabel}
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                              {row.day_fraction}d
                              {Number(row.ot_hours) > 0 ? ` · +${row.ot_hours}h OT` : ""}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
                            <span>
                              {row.time_in || row.time_out
                                ? `${formatManilaTime(row.time_in)} – ${
                                    row.time_out ? formatManilaTime(row.time_out) : "Open"
                                  }`
                                : "Manual entry"}
                            </span>
                            {showFoldsTotal && (
                              <span>{row.effective_fold_share ?? 0} folds</span>
                            )}
                          </div>

                          {row.notes && (
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                              {row.notes}
                            </p>
                          )}

                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => onEditLog?.(row)}
                              className={rowActionClass(rowActionAccents.blue)}
                            >
                              <Pencil size={14} aria-hidden="true" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteLog?.(row)}
                              className={rowActionClass(rowActionAccents.red)}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {/* Day Detail Modal for overflow dates */}
      <Modal
        open={Boolean(detailDate)}
        onClose={() => setDetailDate(null)}
        title={detailDate ? `Attendance · ${detailDate}` : "Attendance"}
        accent="blue"
        size="lg"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
            <button
              type="button"
              onClick={() => setDetailDate(null)}
              className={cancelButtonClass}
            >
              Close
            </button>
            {detailDate && (
              <button
                type="button"
                onClick={() => {
                  const dateToAdd = detailDate;
                  setDetailDate(null);
                  onAddForDate?.(dateToAdd);
                }}
                className={`${submitButtonClass("bg-blue-600 hover:bg-blue-700")} flex items-center justify-center gap-1.5`}
              >
                <Plus size={16} aria-hidden="true" />
                Log Attendance for {detailDate}
              </button>
            )}
          </div>
        }
      >
        <div className="divide-y divide-gray-200 dark:divide-gray-700">
          {detailEntries.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400 italic">
              No attendance logs for this date.
            </p>
          ) : (
            detailEntries.map((row) => {
              const displayName =
                row.full_name || row.username || `#${row.user_id}`;
              const shopLabel =
                row.shop_name || shopNameById.get(Number(row.shop_id)) || "";
              const palette = colorForShop(row.shop_id);

              return (
                <div
                  key={row.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-gray-900 dark:text-gray-100">
                        {displayName}
                      </span>
                      {shopLabel && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium ${palette.badge}`}
                        >
                          {shopLabel}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
                      <span>
                        {row.time_in || row.time_out
                          ? `${formatManilaTime(row.time_in)} – ${
                              row.time_out ? formatManilaTime(row.time_out) : "Open"
                            }`
                          : "Manual entry"}
                      </span>
                      <span className="font-semibold">
                        {row.day_fraction}d
                      </span>
                      <span>{row.ot_hours}h OT</span>
                      {showFoldsTotal && (
                        <span>{row.effective_fold_share ?? 0} folds</span>
                      )}
                    </div>
                    {row.notes && (
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {row.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setDetailDate(null);
                        onEditLog?.(row);
                      }}
                      className={rowActionClass(rowActionAccents.blue)}
                    >
                      <Pencil size={14} aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailDate(null);
                        onDeleteLog?.(row);
                      }}
                      className={rowActionClass(rowActionAccents.red)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </div>
  );
};

export default AttendanceCalendar;
