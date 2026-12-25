// components/schedules/ScheduleCalendar.jsx
import { useMemo, useState } from "react";
import { Plus, Store } from "lucide-react";
import Modal from "../shared/Modal";
import { cancelButtonClass, submitButtonClass } from "../shared/fieldStyles";
import { formatMonthHeading, formatTimeRange } from "../../hooks/useSchedules";
import { buildShopColorMap } from "../../utils/shopColors";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_VISIBLE_CHIPS = 4;

const LEGEND_ITEMS = [
  "Full Day",
  "Half Day",
  "Opening",
  "Closing",
  "Off",
];

const shortName = (worker) => {
  const full = worker.full_name || worker.username || `#${worker.user_id}`;
  return full.length > 14 ? `${full.slice(0, 13)}…` : full;
};

const shortShopName = (name) => {
  if (!name) return "";
  return name.length > 12 ? `${name.slice(0, 11)}…` : name;
};

const ScheduleCalendar = ({
  month,
  today,
  days = [],
  shops = [],
  workers = [],
  getEffectiveCell,
  selectedShopId = "",
  onSelectShop,
  selectedWorkerId = "",
  onSelectWorker,
  shiftBadgeClass,
  shortLabel,
  isLoading = false,
  isFetching = false,
  onEditCell,
  onAddForDate,
}) => {
  const [detailDate, setDetailDate] = useState(null);

  const leadingBlanks = days.length > 0 ? days[0].weekdayIndex : 0;
  const hasMultiShop = shops.length > 1;

  const { sortedShops, colorForShop } = useMemo(
    () => buildShopColorMap(shops),
    [shops]
  );

  const shopNameById = useMemo(() => {
    const map = new Map();
    for (const s of shops) {
      map.set(Number(s.id), s.name);
    }
    return map;
  }, [shops]);

  const visibleShops = useMemo(() => {
    if (!selectedShopId) return shops;
    const targetId = Number(selectedShopId);
    return shops.filter((s) => Number(s.id) === targetId);
  }, [shops, selectedShopId]);

  const visibleWorkers = useMemo(() => {
    if (!selectedWorkerId) return workers;
    const targetId = Number(selectedWorkerId);
    return workers.filter((w) => Number(w.user_id) === targetId);
  }, [workers, selectedWorkerId]);

  const entriesByDate = useMemo(() => {
    const map = new Map();
    for (const day of days) {
      const list = [];
      for (const worker of visibleWorkers) {
        for (const shop of visibleShops) {
          const state = getEffectiveCell(shop.id, worker.user_id, day.date);
          if (state.row) {
            list.push({
              shopId: Number(shop.id),
              shopName: shop.name || shopNameById.get(Number(shop.id)) || `Shop #${shop.id}`,
              worker,
              day,
              row: state.row,
              isDirty: state.isDirty,
            });
          }
        }
      }
      map.set(day.date, list);
    }
    return map;
  }, [days, visibleWorkers, visibleShops, getEffectiveCell, shopNameById]);

  const summary = useMemo(() => {
    let shiftCount = 0;
    const workersSeen = new Set();
    const shopsSeen = new Set();
    for (const list of entriesByDate.values()) {
      shiftCount += list.length;
      for (const item of list) {
        workersSeen.add(Number(item.worker.user_id));
        shopsSeen.add(Number(item.shopId));
      }
    }
    return {
      shiftCount,
      workersScheduled: workersSeen.size,
      shopsScheduled: shopsSeen.size,
    };
  }, [entriesByDate]);

  const detailDay = detailDate
    ? days.find((d) => d.date === detailDate) ?? null
    : null;
  const detailEntries = detailDate ? (entriesByDate.get(detailDate) ?? []) : [];

  const agendaDays = useMemo(
    () =>
      days
        .map((day) => ({
          day,
          entries: entriesByDate.get(day.date) ?? [],
        }))
        .filter((item) => item.entries.length > 0),
    [days, entriesByDate]
  );

  const isSingleWorker = Boolean(selectedWorkerId) && visibleWorkers.length === 1;
  const isSingleShop = visibleShops.length === 1;
  const showShopTags = hasMultiShop && !selectedShopId;

  const chipAriaLabel = (entry) => {
    const displayName = entry.worker.full_name || entry.worker.username;
    const suffix = hasMultiShop ? ` at ${entry.shopName}` : "";
    return `${displayName} on ${entry.day.date}: ${entry.row.shift_label}${suffix}`;
  };

  return (
    <div className="space-y-4">
      {/* Summary & Filters bar */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
            {formatMonthHeading(month)}
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}

          {hasMultiShop && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="calendar-shop-filter"
                className="text-xs font-medium text-gray-600 dark:text-gray-300"
              >
                Shop:
              </label>
              <select
                id="calendar-shop-filter"
                aria-label="Filter calendar by shop"
                value={selectedShopId}
                onChange={(e) => onSelectShop?.(e.target.value)}
                className="min-h-10 px-3 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-100"
              >
                <option value="">All Shops</option>
                {shops.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-2">
            <label
              htmlFor="calendar-worker-filter"
              className="text-xs font-medium text-gray-600 dark:text-gray-300"
            >
              Show:
            </label>
            <select
              id="calendar-worker-filter"
              aria-label="Filter calendar by worker"
              value={selectedWorkerId}
              onChange={(e) => onSelectWorker(e.target.value)}
              disabled={workers.length === 0}
              className="min-h-10 px-3 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-100"
            >
              <option value="">All Workers</option>
              {workers.map((w) => (
                <option key={w.user_id} value={String(w.user_id)}>
                  {w.full_name || w.username}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
          <span className="px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200 font-medium">
            Assigned Shifts: <strong>{summary.shiftCount}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium">
            Workers Scheduled:{" "}
            <strong className="text-gray-900 dark:text-gray-100">
              {summary.workersScheduled}
            </strong>
          </span>
          {hasMultiShop && summary.shopsScheduled > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-purple-50 dark:bg-purple-900/40 text-purple-800 dark:text-purple-200 font-medium">
              Shops: <strong>{summary.shopsScheduled}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Color legend: shops when viewing All Shops in multi-shop mode, shift types otherwise */}
      <div
        aria-label={showShopTags ? "Shop color legend" : "Shift type legend"}
        className="flex flex-wrap items-center gap-2 text-xs"
      >
        {showShopTags ? (
          <>
            <span className="font-medium text-gray-500 dark:text-gray-400 flex items-center gap-1 mr-1">
              <Store size={13} aria-hidden="true" />
              Shops:
            </span>
            {sortedShops.map((shop) => {
              const palette = colorForShop(shop.id);
              return (
                <span
                  key={shop.id}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-medium bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${palette.dot}`}
                    aria-hidden="true"
                  />
                  {shop.name}
                </span>
              );
            })}
          </>
        ) : (
          LEGEND_ITEMS.map((label) => (
            <span
              key={label}
              className={`px-2 py-0.5 rounded-full border font-medium ${shiftBadgeClass(label)}`}
            >
              {label}
            </span>
          ))
        )}
        <span className="ml-auto text-gray-500 dark:text-gray-400">
          Amber ring = unsaved change
        </span>
      </div>

      {isLoading ? (
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-12 text-center text-gray-500 dark:text-gray-400 animate-pulse">
          Loading monthly duty schedule…
        </div>
      ) : workers.length === 0 ? (
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-12 text-center text-gray-500 dark:text-gray-400 italic">
          No active workers in your scope for this shop.
        </div>
      ) : (
        <>
          {/* Desktop 7-column Sun–Sat calendar */}
          <div className="hidden md:block bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
            <div className="grid grid-cols-7 bg-gray-50 dark:bg-gray-900/70 border-b border-gray-200 dark:border-gray-700">
              {WEEKDAY_HEADERS.map((weekday) => (
                <div
                  key={weekday}
                  className="px-2 py-2.5 text-center text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300 border-r last:border-r-0 border-gray-200 dark:border-gray-700"
                >
                  {weekday}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 divide-x divide-y divide-gray-200 dark:divide-gray-700">
              {Array.from({ length: leadingBlanks }).map((_, idx) => (
                <div
                  key={`blank-${idx}`}
                  className="min-h-28 bg-gray-50/70 dark:bg-gray-900/40"
                />
              ))}

              {days.map((day) => {
                const entries = entriesByDate.get(day.date) ?? [];
                const isToday = day.date === today;
                const overflow = entries.length - MAX_VISIBLE_CHIPS;
                const visibleEntries =
                  overflow > 0 ? entries.slice(0, MAX_VISIBLE_CHIPS) : entries;
                const singleEmpty =
                  isSingleWorker && isSingleShop && entries.length === 0;

                return (
                  <div
                    key={day.date}
                    onClick={
                      singleEmpty
                        ? () =>
                            onEditCell(visibleWorkers[0], day, visibleShops[0].id)
                        : undefined
                    }
                    className={`min-h-28 p-1.5 flex flex-col gap-1 transition-colors ${
                      isToday
                        ? "bg-blue-50/70 dark:bg-blue-950/35 ring-1 ring-inset ring-blue-300 dark:ring-blue-700"
                        : day.isWeekend
                          ? "bg-gray-50/80 dark:bg-gray-900/40"
                          : "bg-white dark:bg-gray-800"
                    } ${
                      singleEmpty
                        ? "cursor-pointer hover:bg-gray-100/70 dark:hover:bg-gray-700/40"
                        : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`inline-flex items-center justify-center min-w-6 h-6 px-1 rounded-full text-xs font-bold ${
                          isToday
                            ? "bg-blue-600 text-white"
                            : "text-gray-700 dark:text-gray-200"
                        }`}
                      >
                        {day.day}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddForDate(day);
                        }}
                        aria-label={`Assign shift on ${day.date}`}
                        className="w-6 h-6 rounded flex items-center justify-center text-gray-400 hover:text-blue-700 hover:bg-blue-100 dark:text-gray-500 dark:hover:text-blue-200 dark:hover:bg-blue-900/50 transition-colors"
                      >
                        <Plus size={14} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex flex-col gap-1 mt-0.5">
                      {visibleEntries.map((entry) => {
                        const { shopId, shopName, worker, row, isDirty } = entry;
                        const timeRange = formatTimeRange(
                          row.start_time,
                          row.end_time
                        );
                        const shopPalette = colorForShop(shopId);
                        const chipClass = showShopTags
                          ? shopPalette.chip
                          : shiftBadgeClass(row.shift_label);
                        return (
                          <button
                            key={`${shopId}-${worker.user_id}-${day.date}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditCell(worker, day, shopId);
                            }}
                            aria-label={chipAriaLabel(entry)}
                            className={`w-full text-left px-1.5 py-1 rounded border text-[11px] leading-tight transition ${chipClass} ${
                              isDirty
                                ? "ring-2 ring-amber-400 dark:ring-amber-500"
                                : ""
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-semibold truncate">
                                {isSingleWorker
                                  ? row.shift_label
                                  : shortName(worker)}
                              </span>
                              {!isSingleWorker && (
                                <span className="text-[10px] font-bold shrink-0 opacity-90">
                                  {shortLabel(row.shift_label)}
                                </span>
                              )}
                            </div>
                            {showShopTags && (
                              <div className="mt-0.5 flex items-center">
                                <span
                                  className={`inline-flex items-center gap-1 px-1 rounded text-[9px] font-medium truncate max-w-full ${shopPalette.badge}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${shopPalette.dot}`}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">
                                    {shortShopName(shopName)}
                                  </span>
                                </span>
                              </div>
                            )}
                            {timeRange && (
                              <div className="text-[10px] opacity-80 truncate">
                                {timeRange}
                              </div>
                            )}
                          </button>
                        );
                      })}

                      {overflow > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailDate(day.date);
                          }}
                          className="w-full text-left px-1.5 py-0.5 rounded text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/40"
                        >
                          +{overflow} more
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile agenda view */}
          <div className="md:hidden space-y-3">
            {agendaDays.length === 0 ? (
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-8 text-center space-y-3">
                <p className="text-sm text-gray-500 dark:text-gray-400 italic">
                  No shifts scheduled for {formatMonthHeading(month)}.
                </p>
                {days[0] && (
                  <button
                    type="button"
                    onClick={() => onAddForDate(days[0])}
                    className={`${submitButtonClass("bg-blue-600 hover:bg-blue-700")} inline-flex items-center gap-1.5`}
                  >
                    <Plus size={16} aria-hidden="true" />
                    Assign First Shift
                  </button>
                )}
              </div>
            ) : (
              agendaDays.map(({ day, entries }) => (
                <div
                  key={day.date}
                  className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden"
                >
                  <div className="px-4 py-2.5 bg-gray-50 dark:bg-gray-900/60 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                    <span className="font-semibold text-sm text-gray-800 dark:text-gray-100">
                      {day.date} ({day.weekdayShort})
                    </span>
                    <button
                      type="button"
                      onClick={() => onAddForDate(day)}
                      aria-label={`Assign shift on ${day.date}`}
                      className="min-h-9 px-2.5 rounded-md text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/40 flex items-center gap-1"
                    >
                      <Plus size={14} aria-hidden="true" />
                      Add
                    </button>
                  </div>
                  <div className="p-3 space-y-2">
                    {entries.map((entry) => {
                      const { shopId, shopName, worker, row, isDirty } = entry;
                      const displayName = worker.full_name || worker.username;
                      const timeRange = formatTimeRange(
                        row.start_time,
                        row.end_time
                      );
                      const shopPalette = colorForShop(shopId);
                      const chipClass = showShopTags
                        ? shopPalette.chip
                        : shiftBadgeClass(row.shift_label);
                      return (
                        <button
                          key={`${shopId}-${worker.user_id}-${day.date}`}
                          type="button"
                          onClick={() => onEditCell(worker, day, shopId)}
                          className={`w-full text-left px-3 py-2.5 rounded-lg border flex items-center justify-between gap-2 ${chipClass} ${
                            isDirty
                              ? "ring-2 ring-amber-400 dark:ring-amber-500"
                              : ""
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-sm truncate">
                              {displayName}
                            </div>
                            {hasMultiShop && (
                              <div className="mt-0.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium ${shopPalette.badge}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${shopPalette.dot}`}
                                    aria-hidden="true"
                                  />
                                  {shopName}
                                </span>
                              </div>
                            )}
                            {timeRange && (
                              <div className="text-xs opacity-80">
                                {timeRange}
                              </div>
                            )}
                          </div>
                          <span className="text-xs font-bold shrink-0">
                            {row.shift_label}
                          </span>
                        </button>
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
        open={Boolean(detailDay)}
        onClose={() => setDetailDate(null)}
        title={
          detailDay
            ? `Shifts on ${detailDay.date} (${detailDay.weekdayShort})`
            : "Day Shifts"
        }
        accent="blue"
        size="md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (!detailDay) return;
                const d = detailDay;
                setDetailDate(null);
                onAddForDate(d);
              }}
              className={`${submitButtonClass("bg-blue-600 hover:bg-blue-700")} inline-flex items-center justify-center gap-1.5`}
            >
              <Plus size={16} aria-hidden="true" />
              Assign Shift
            </button>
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
        <div className="space-y-2">
          {detailEntries.map((entry) => {
            const { shopId, shopName, worker, day, row, isDirty } = entry;
            const displayName = worker.full_name || worker.username;
            const timeRange = formatTimeRange(row.start_time, row.end_time);
            const shopPalette = colorForShop(shopId);
            const chipClass = showShopTags
              ? shopPalette.chip
              : shiftBadgeClass(row.shift_label);
            return (
              <button
                key={`${shopId}-${worker.user_id}-${day.date}`}
                type="button"
                onClick={() => {
                  setDetailDate(null);
                  onEditCell(worker, day, shopId);
                }}
                className={`w-full text-left px-3 py-2.5 rounded-lg border flex items-center justify-between gap-3 ${chipClass} ${
                  isDirty ? "ring-2 ring-amber-400 dark:ring-amber-500" : ""
                }`}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm">{displayName}</div>
                  {hasMultiShop && (
                    <div className="mt-0.5">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium ${shopPalette.badge}`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${shopPalette.dot}`}
                          aria-hidden="true"
                        />
                        {shopName}
                      </span>
                    </div>
                  )}
                  {timeRange && (
                    <div className="text-xs opacity-80">{timeRange}</div>
                  )}
                  {row.notes && (
                    <div className="text-xs opacity-75 truncate">
                      {row.notes}
                    </div>
                  )}
                </div>
                <span className="text-xs font-bold shrink-0">
                  {row.shift_label}
                </span>
              </button>
            );
          })}
        </div>
      </Modal>
    </div>
  );
};

export default ScheduleCalendar;
