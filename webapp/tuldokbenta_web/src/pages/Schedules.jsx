// pages/Schedules.jsx
import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Save, Table, Trash2, Wand2 } from "lucide-react";
import ScheduleCalendar from "../components/schedules/ScheduleCalendar";
import Modal from "../components/shared/Modal";
import { useActiveShop } from "../hooks/useActiveShop";
import { useFeedback } from "../context/FeedbackContext";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";
import {
  buildMonthDays,
  currentMonthString,
  formatMonthHeading,
  formatTimeRange,
  shiftMonth,
  todayIsoString,
  useSchedules,
} from "../hooks/useSchedules";

const SHIFT_PRESETS = [
  { label: "Full Day", start_time: "08:00", end_time: "17:00", short: "Full" },
  { label: "Half Day", start_time: "08:00", end_time: "12:00", short: "Half" },
  { label: "Opening", start_time: "07:00", end_time: "15:00", short: "Open" },
  { label: "Closing", start_time: "13:00", end_time: "21:00", short: "Close" },
  { label: "Off", start_time: "", end_time: "", short: "Off" },
];

const shiftBadgeClass = (label) => {
  switch ((label || "").toLowerCase()) {
    case "full day":
      return "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 border-blue-200 dark:border-blue-700";
    case "half day":
      return "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/60 dark:text-yellow-200 border-yellow-200 dark:border-yellow-700";
    case "opening":
      return "bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200 border-green-200 dark:border-green-700";
    case "closing":
      return "bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200 border-purple-200 dark:border-purple-700";
    case "off":
      return "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600";
    default:
      return "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200 border-indigo-200 dark:border-indigo-700";
  }
};

const shortLabel = (label) => {
  const found = SHIFT_PRESETS.find(
    (preset) => preset.label.toLowerCase() === (label || "").toLowerCase()
  );
  if (found) return found.short;
  if (!label) return "";
  return label.length > 6 ? `${label.slice(0, 5)}…` : label;
};

const cellKey = (shopId, userId, dutyDate) =>
  `${Number(shopId)}:${Number(userId)}:${dutyDate}`;

const normalizeTimeInput = (raw) => (raw ? String(raw).slice(0, 5) : "");

const Schedules = () => {
  const {
    shopId: activeShopId,
    shop: activeShop,
    shops: sessionShops,
  } = useActiveShop();

  const [month, setMonth] = useState(() => currentMonthString());
  const today = useMemo(() => todayIsoString(), []);
  const days = useMemo(() => buildMonthDays(month), [month]);

  const {
    shops: apiShops,
    workers,
    schedules,
    isLoading,
    isFetching,
    error,
    mutationError,
    isSaving,
    resetError,
    saveSchedules,
  } = useSchedules(month, { scope: "all" });

  const availableShops = useMemo(() => {
    if (apiShops.length > 0) return apiShops;
    if (sessionShops.length > 0) {
      return sessionShops.map((s) => ({ id: Number(s.id), name: s.name }));
    }
    if (activeShopId) {
      return [
        { id: Number(activeShopId), name: activeShop?.name || "Current Shop" },
      ];
    }
    return [];
  }, [apiShops, sessionShops, activeShopId, activeShop]);

  const hasMultiShop = availableShops.length > 1;

  // View mode controls
  const [viewMode, setViewMode] = useState("calendar"); // "calendar" | "grid"
  const [calendarShopId, setCalendarShopId] = useState("");
  const [calendarWorkerId, setCalendarWorkerId] = useState("");
  const [gridShopId, setGridShopId] = useState("");

  // Staged edits keyed by month -> `${shopId}:${userId}:${dutyDate}` -> entry payload
  const [draftsByMonth, setDraftsByMonth] = useState({});
  const [selectedQuickWorkerId, setSelectedQuickWorkerId] = useState("");
  const [selectedQuickShopId, setSelectedQuickShopId] = useState("");
  const [editingCell, setEditingCell] = useState(null);
  const [editorForm, setEditorForm] = useState(null);
  const [editorError, setEditorError] = useState(null);
  const { showSuccess, showError } = useFeedback();

  const monthDrafts = draftsByMonth[month] ?? {};

  const fallbackShopId = useMemo(() => {
    if (
      activeShopId &&
      availableShops.some((s) => Number(s.id) === Number(activeShopId))
    ) {
      return Number(activeShopId);
    }
    return availableShops[0] ? Number(availableShops[0].id) : Number(activeShopId || 0);
  }, [activeShopId, availableShops]);

  const resolvedGridShopId = useMemo(() => {
    if (
      gridShopId &&
      availableShops.some((s) => String(s.id) === String(gridShopId))
    ) {
      return Number(gridShopId);
    }
    return fallbackShopId;
  }, [gridShopId, availableShops, fallbackShopId]);

  const resolvedQuickShopId = useMemo(() => {
    if (
      selectedQuickShopId &&
      availableShops.some((s) => String(s.id) === String(selectedQuickShopId))
    ) {
      return Number(selectedQuickShopId);
    }
    if (
      viewMode === "calendar" &&
      calendarShopId &&
      availableShops.some((s) => String(s.id) === String(calendarShopId))
    ) {
      return Number(calendarShopId);
    }
    if (viewMode === "grid") {
      return resolvedGridShopId;
    }
    return fallbackShopId;
  }, [
    selectedQuickShopId,
    availableShops,
    viewMode,
    calendarShopId,
    resolvedGridShopId,
    fallbackShopId,
  ]);

  const savedByCell = useMemo(() => {
    const map = new Map();
    for (const row of schedules) {
      const sid = row.shop_id ?? fallbackShopId;
      map.set(cellKey(sid, row.user_id, row.duty_date), row);
    }
    return map;
  }, [schedules, fallbackShopId]);

  const dirtyEntries = useMemo(() => Object.values(monthDrafts), [monthDrafts]);

  const resolvedQuickWorkerId = useMemo(() => {
    if (
      selectedQuickWorkerId &&
      workers.some((w) => String(w.user_id) === String(selectedQuickWorkerId))
    ) {
      return String(selectedQuickWorkerId);
    }
    return workers[0] ? String(workers[0].user_id) : "";
  }, [selectedQuickWorkerId, workers]);

  const getEffectiveCell = (shopId, userId, dutyDate) => {
    const key = cellKey(shopId, userId, dutyDate);
    if (Object.prototype.hasOwnProperty.call(monthDrafts, key)) {
      const draft = monthDrafts[key];
      return {
        row: draft.action === "delete" ? null : draft,
        isDirty: true,
        isDeleted: draft.action === "delete",
      };
    }
    return {
      row: savedByCell.get(key) ?? null,
      isDirty: false,
      isDeleted: false,
    };
  };

  const setMonthDraft = (updater) => {
    resetError();
    setDraftsByMonth((prev) => {
      const current = prev[month] ?? {};
      const nextMonthDraft = updater(current);
      if (Object.keys(nextMonthDraft).length === 0) {
        const copy = { ...prev };
        delete copy[month];
        return copy;
      }
      return { ...prev, [month]: nextMonthDraft };
    });
  };

  const openCellEditor = (
    worker,
    day,
    targetShopId = resolvedGridShopId,
    { allowWorkerPick = false } = {}
  ) => {
    const sid = Number(targetShopId ?? fallbackShopId);
    const { row } = getEffectiveCell(sid, worker.user_id, day.date);
    setEditorError(null);
    setEditingCell({
      worker,
      day,
      shopId: sid,
      originalShopId: sid,
      hasOriginalRow: Boolean(row),
      allowWorkerPick,
    });
    setEditorForm({
      shift_label: row?.shift_label ?? "Full Day",
      start_time: normalizeTimeInput(row?.start_time),
      end_time: normalizeTimeInput(row?.end_time),
      notes: row?.notes ?? "",
    });
  };

  const handleAddForDate = (day) => {
    if (workers.length === 0) return;
    const defaultShop = calendarShopId ? Number(calendarShopId) : fallbackShopId;
    if (calendarWorkerId) {
      const target = workers.find(
        (w) => String(w.user_id) === String(calendarWorkerId)
      );
      if (target) {
        openCellEditor(target, day, defaultShop, { allowWorkerPick: false });
        return;
      }
    }
    const firstUnassigned = workers.find(
      (w) => !getEffectiveCell(defaultShop, w.user_id, day.date).row
    );
    const fallbackWorker =
      workers.find((w) => String(w.user_id) === String(resolvedQuickWorkerId)) ??
      workers[0];
    openCellEditor(firstUnassigned ?? fallbackWorker, day, defaultShop, {
      allowWorkerPick: true,
    });
  };

  const handleEditorWorkerChange = (nextUserId) => {
    if (!editingCell) return;
    const nextWorker = workers.find(
      (w) => String(w.user_id) === String(nextUserId)
    );
    if (!nextWorker) return;
    const { row } = getEffectiveCell(
      editingCell.shopId,
      nextWorker.user_id,
      editingCell.day.date
    );
    setEditorError(null);
    setEditingCell((prev) =>
      prev
        ? {
            ...prev,
            worker: nextWorker,
            originalShopId: prev.shopId,
            hasOriginalRow: Boolean(row),
          }
        : prev
    );
    setEditorForm({
      shift_label: row?.shift_label ?? "Full Day",
      start_time: normalizeTimeInput(row?.start_time),
      end_time: normalizeTimeInput(row?.end_time),
      notes: row?.notes ?? "",
    });
  };

  const handleEditorShopChange = (nextShopIdRaw) => {
    if (!editingCell) return;
    const nextShopId = Number(nextShopIdRaw);
    if (!nextShopId) return;
    setEditorError(null);
    setEditingCell((prev) =>
      prev ? { ...prev, shopId: nextShopId } : prev
    );
  };

  const closeCellEditor = () => {
    setEditingCell(null);
    setEditorForm(null);
    setEditorError(null);
  };

  const handleApplyCell = () => {
    if (!editingCell || !editorForm) return;
    const trimmedLabel = editorForm.shift_label.trim();
    if (!trimmedLabel || trimmedLabel.length > 50) {
      setEditorError("Shift label must be between 1 and 50 characters.");
      return;
    }
    const trimmedNotes = editorForm.notes.trim();
    if (trimmedNotes.length > 500) {
      setEditorError("Notes must be at most 500 characters.");
      return;
    }

    const nextShopId = Number(editingCell.shopId);
    const origShopId = Number(editingCell.originalShopId);
    const movedShop = editingCell.hasOriginalRow && origShopId !== nextShopId;
    const destKey = cellKey(nextShopId, editingCell.worker.user_id, editingCell.day.date);

    setMonthDraft((current) => {
      const next = { ...current };
      if (movedShop) {
        const origKey = cellKey(
          origShopId,
          editingCell.worker.user_id,
          editingCell.day.date
        );
        if (savedByCell.has(origKey)) {
          next[origKey] = {
            shop_id: origShopId,
            user_id: editingCell.worker.user_id,
            duty_date: editingCell.day.date,
            action: "delete",
          };
        } else {
          delete next[origKey];
        }
      }
      next[destKey] = {
        shop_id: nextShopId,
        user_id: editingCell.worker.user_id,
        duty_date: editingCell.day.date,
        action: "upsert",
        shift_label: trimmedLabel,
        start_time: editorForm.start_time || null,
        end_time: editorForm.end_time || null,
        notes: trimmedNotes || null,
      };
      return next;
    });
    closeCellEditor();
  };

  const handleClearCell = () => {
    if (!editingCell) return;
    const targetShop = editingCell.hasOriginalRow
      ? editingCell.originalShopId
      : editingCell.shopId;
    const key = cellKey(
      targetShop,
      editingCell.worker.user_id,
      editingCell.day.date
    );
    const hasSaved = savedByCell.has(key);

    setMonthDraft((current) => {
      const next = { ...current };
      if (hasSaved) {
        next[key] = {
          shop_id: Number(targetShop),
          user_id: editingCell.worker.user_id,
          duty_date: editingCell.day.date,
          action: "delete",
        };
      } else {
        delete next[key];
      }
      return next;
    });
    closeCellEditor();
  };

  const handleFillWeekdaysFullDay = () => {
    const workerId = Number(resolvedQuickWorkerId);
    const shopId = Number(resolvedQuickShopId);
    if (!workerId || !shopId) return;

    setMonthDraft((current) => {
      const next = { ...current };
      for (const day of days) {
        if (day.isWeekend) continue;
        const key = cellKey(shopId, workerId, day.date);
        next[key] = {
          shop_id: shopId,
          user_id: workerId,
          duty_date: day.date,
          action: "upsert",
          shift_label: "Full Day",
          start_time: "08:00",
          end_time: "17:00",
          notes: null,
        };
      }
      return next;
    });
  };

  const handleClearWorkerMonth = () => {
    const workerId = Number(resolvedQuickWorkerId);
    const shopId = Number(resolvedQuickShopId);
    if (!workerId || !shopId) return;

    setMonthDraft((current) => {
      const next = { ...current };
      for (const day of days) {
        const key = cellKey(shopId, workerId, day.date);
        if (savedByCell.has(key)) {
          next[key] = {
            shop_id: shopId,
            user_id: workerId,
            duty_date: day.date,
            action: "delete",
          };
        } else {
          delete next[key];
        }
      }
      return next;
    });
  };

  const handleDiscard = () => {
    setMonthDraft(() => ({}));
  };

  const handleSave = async () => {
    if (dirtyEntries.length === 0 || isSaving) return;
    const payloadEntries = dirtyEntries.map((entry) => {
      if (
        entry.shop_id === undefined ||
        entry.shop_id === null ||
        Number(entry.shop_id) === Number(activeShopId)
      ) {
        const { shop_id: _omitted, ...rest } = entry;
        return rest;
      }
      return { ...entry, shop_id: Number(entry.shop_id) };
    });

    const res = await saveSchedules({
      month,
      entries: payloadEntries,
    });
    if (res.ok) {
      setDraftsByMonth((prev) => {
        const copy = { ...prev };
        delete copy[month];
        return copy;
      });
      const upsertedCount = res.data?.upserted_count ?? 0;
      const deletedCount = res.data?.deleted_count ?? 0;
      showSuccess(
        `Saved ${formatMonthHeading(month)} schedule (${upsertedCount} updated, ${deletedCount} cleared).`,
        "Schedule Saved"
      );
    } else {
      showError(res.message || "Could not save duty schedule.", "Save Failed");
    }
  };

  const handleMonthChange = (nextMonth) => {
    if (!nextMonth || !/^\d{4}-\d{2}$/.test(nextMonth)) return;
    resetError();
    setMonth(nextMonth);
  };

  const activeGridShopName =
    availableShops.find((s) => Number(s.id) === resolvedGridShopId)?.name || "";

  return (
    <div className="max-w-7xl mx-auto px-2 sm:px-4 py-4 sm:py-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <CalendarDays size={26} className="text-blue-600 dark:text-blue-400" aria-hidden="true" />
            Duty Schedule
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
            Plan monthly worker shifts across shops. Click any shift or day to assign, edit, move shops, or clear, then save changes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Schedule view mode"
            className="inline-flex rounded-md border border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-900 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "calendar"}
              onClick={() => setViewMode("calendar")}
              className={`min-h-10 px-3 rounded text-sm font-medium flex items-center gap-1.5 transition-colors ${
                viewMode === "calendar"
                  ? "bg-white dark:bg-gray-800 text-blue-700 dark:text-blue-300 shadow-sm"
                  : "text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <CalendarDays size={15} aria-hidden="true" />
              Calendar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
              className={`min-h-10 px-3 rounded text-sm font-medium flex items-center gap-1.5 transition-colors ${
                viewMode === "grid"
                  ? "bg-white dark:bg-gray-800 text-blue-700 dark:text-blue-300 shadow-sm"
                  : "text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <Table size={15} aria-hidden="true" />
              Grid
            </button>
          </div>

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

      {/* Quick-fill & Save bar */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="quick-fill-worker"
            className="text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            Quick fill:
          </label>
          <select
            id="quick-fill-worker"
            aria-label="Quick-fill worker"
            value={resolvedQuickWorkerId}
            onChange={(e) => setSelectedQuickWorkerId(e.target.value)}
            disabled={workers.length === 0}
            className="min-h-11 px-3 py-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-100"
          >
            {workers.length === 0 ? (
              <option value="">No active workers</option>
            ) : (
              workers.map((w) => (
                <option key={w.user_id} value={w.user_id}>
                  {w.full_name || w.username}
                </option>
              ))
            )}
          </select>

          {hasMultiShop && (
            <select
              id="quick-fill-shop"
              aria-label="Quick-fill shop"
              value={String(resolvedQuickShopId)}
              onChange={(e) => setSelectedQuickShopId(e.target.value)}
              className="min-h-11 px-3 py-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-100"
            >
              {availableShops.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={handleFillWeekdaysFullDay}
            disabled={!resolvedQuickWorkerId || !resolvedQuickShopId || days.length === 0}
            className="min-h-11 px-3 py-2 rounded-md border border-blue-200 dark:border-blue-700 bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            <Wand2 size={16} aria-hidden="true" />
            Fill Weekdays Full Day
          </button>

          <button
            type="button"
            onClick={handleClearWorkerMonth}
            disabled={!resolvedQuickWorkerId || !resolvedQuickShopId || days.length === 0}
            className="min-h-11 px-3 py-2 rounded-md border border-gray-200 dark:border-gray-600 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            <Trash2 size={16} aria-hidden="true" />
            Clear Worker Month
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {dirtyEntries.length > 0 && (
            <>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                {dirtyEntries.length} unsaved {dirtyEntries.length === 1 ? "change" : "changes"}
              </span>
              <button
                type="button"
                onClick={handleDiscard}
                disabled={isSaving}
                className={cancelButtonClass}
              >
                Discard
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={dirtyEntries.length === 0 || isSaving}
            className={`${submitButtonClass("bg-blue-600 hover:bg-blue-700")} flex items-center gap-2`}
          >
            <Save size={16} aria-hidden="true" />
            {isSaving ? "Saving…" : "Save Schedule"}
          </button>
        </div>
      </div>

      {(error || mutationError) && (
        <div role="alert" className={alertClass}>
          {mutationError || error}
        </div>
      )}

      {/* Monthly Calendar or Matrix Roster Grid */}
      {viewMode === "calendar" ? (
        <ScheduleCalendar
          month={month}
          today={today}
          days={days}
          shops={availableShops}
          workers={workers}
          getEffectiveCell={getEffectiveCell}
          selectedShopId={calendarShopId}
          onSelectShop={setCalendarShopId}
          selectedWorkerId={calendarWorkerId}
          onSelectWorker={setCalendarWorkerId}
          shiftBadgeClass={shiftBadgeClass}
          shortLabel={shortLabel}
          isLoading={isLoading}
          isFetching={isFetching}
          onEditCell={openCellEditor}
          onAddForDate={handleAddForDate}
        />
      ) : (
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-semibold text-gray-800 dark:text-gray-100">
                {formatMonthHeading(month)}
                {activeGridShopName && hasMultiShop ? ` · ${activeGridShopName}` : ""}
              </h2>
              {hasMultiShop && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="grid-shop-select"
                    className="text-xs font-medium text-gray-600 dark:text-gray-300"
                  >
                    Shop:
                  </label>
                  <select
                    id="grid-shop-select"
                    aria-label="Grid shop"
                    value={String(resolvedGridShopId)}
                    onChange={(e) => setGridShopId(e.target.value)}
                    className="min-h-9 px-2.5 py-1 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs text-gray-800 dark:text-gray-100"
                  >
                    {availableShops.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {isFetching && !isLoading && (
              <span className="text-xs text-gray-500 dark:text-gray-400">
                Refreshing…
              </span>
            )}
          </div>

          {isLoading ? (
            <p className="py-12 text-center text-gray-500 dark:text-gray-400 animate-pulse">
              Loading monthly duty schedule…
            </p>
          ) : workers.length === 0 ? (
            <p className="py-12 text-center text-gray-500 dark:text-gray-400 italic">
              No active workers in your scope for this shop.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-900/70 border-b border-gray-200 dark:border-gray-700">
                    <th
                      scope="col"
                      className="sticky left-0 z-10 bg-gray-50 dark:bg-gray-900 px-3 py-2.5 text-left font-semibold text-gray-700 dark:text-gray-200 border-r border-gray-200 dark:border-gray-700 min-w-40"
                    >
                      Worker
                    </th>
                    {days.map((day) => {
                      const isToday = day.date === today;
                      return (
                        <th
                          key={day.date}
                          scope="col"
                          className={`px-1.5 py-2 text-center font-medium border-r border-gray-200 dark:border-gray-700 min-w-14 ${
                            isToday
                              ? "bg-blue-100/80 dark:bg-blue-900/50 text-blue-800 dark:text-blue-200"
                              : day.isWeekend
                                ? "bg-gray-100 dark:bg-gray-800/90 text-gray-500 dark:text-gray-400"
                                : "text-gray-700 dark:text-gray-200"
                          }`}
                        >
                          <div className="font-bold">{day.day}</div>
                          <div className="text-[10px] uppercase">{day.weekdayShort}</div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {workers.map((worker) => {
                    const displayName = worker.full_name || worker.username;
                    return (
                      <tr key={worker.user_id} className="hover:bg-gray-50/50 dark:hover:bg-gray-700/30">
                        <th
                          scope="row"
                          className="sticky left-0 z-10 bg-white dark:bg-gray-800 px-3 py-2 text-left border-r border-gray-200 dark:border-gray-700"
                        >
                          <div className="font-semibold text-sm text-gray-900 dark:text-gray-100 truncate max-w-36">
                            {displayName}
                          </div>
                          <div className="text-[11px] font-normal text-gray-500 dark:text-gray-400">
                            @{worker.username}
                          </div>
                        </th>

                        {days.map((day) => {
                          const { row, isDirty, isDeleted } = getEffectiveCell(
                            resolvedGridShopId,
                            worker.user_id,
                            day.date
                          );
                          const isToday = day.date === today;
                          const timeRange = row
                            ? formatTimeRange(row.start_time, row.end_time)
                            : "";

                          return (
                            <td
                              key={day.date}
                              className={`p-1 border-r border-gray-200 dark:border-gray-700 text-center align-middle ${
                                isToday
                                  ? "bg-blue-50/60 dark:bg-blue-950/30"
                                  : day.isWeekend
                                    ? "bg-gray-50 dark:bg-gray-900/40"
                                    : ""
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openCellEditor(worker, day, resolvedGridShopId)
                                }
                                aria-label={`${displayName} on ${day.date}: ${
                                  row ? row.shift_label : "Unassigned"
                                }`}
                                className={`w-full min-h-11 px-1 py-1 rounded border transition flex flex-col items-center justify-center gap-0.5 ${
                                  row
                                    ? shiftBadgeClass(row.shift_label)
                                    : isDeleted
                                      ? "border-dashed border-red-300 dark:border-red-700 text-red-400 dark:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                                      : "border-transparent text-gray-400 dark:text-gray-500 hover:border-gray-300 dark:hover:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700/60"
                                } ${isDirty ? "ring-2 ring-amber-400 dark:ring-amber-500" : ""}`}
                              >
                                {row ? (
                                  <>
                                    <span className="font-semibold leading-tight">
                                      {shortLabel(row.shift_label)}
                                    </span>
                                    {timeRange && (
                                      <span className="text-[9px] opacity-80 leading-none">
                                        {timeRange}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-xs leading-none">+</span>
                                )}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Shift Cell Editor Modal */}
      <Modal
        open={Boolean(editingCell && editorForm)}
        onClose={closeCellEditor}
        title={
          editingCell
            ? `${editingCell.worker.full_name || editingCell.worker.username} · ${editingCell.day.date}`
            : "Edit Shift"
        }
        accent="blue"
        size="md"
        footer={
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <button
              type="button"
              onClick={handleClearCell}
              className="px-4 py-2.5 min-h-11 rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50 font-medium transition-colors"
            >
              Clear / Remove Shift
            </button>

            <div className="flex flex-col-reverse sm:flex-row gap-2">
              <button
                type="button"
                onClick={closeCellEditor}
                className={cancelButtonClass}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyCell}
                className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
              >
                Apply Shift
              </button>
            </div>
          </div>
        }
      >
        {editorError && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {editorError}
          </div>
        )}

        {editorForm && (
          <div className="space-y-4">
            <div
              className={`grid grid-cols-1 ${
                editingCell?.allowWorkerPick && workers.length > 1
                  ? "sm:grid-cols-2"
                  : ""
              } gap-4`}
            >
              <div>
                <label className={labelClass} htmlFor="schedule-editor-shop">
                  Shop
                </label>
                <select
                  id="schedule-editor-shop"
                  aria-label="Shift shop"
                  value={String(editingCell.shopId)}
                  disabled={!hasMultiShop}
                  onChange={(e) => handleEditorShopChange(e.target.value)}
                  className={inputClass}
                >
                  {availableShops.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {editingCell?.allowWorkerPick && workers.length > 1 && (
                <div>
                  <label className={labelClass} htmlFor="schedule-editor-worker">
                    Worker
                  </label>
                  <select
                    id="schedule-editor-worker"
                    value={String(editingCell.worker.user_id)}
                    onChange={(e) => handleEditorWorkerChange(e.target.value)}
                    className={inputClass}
                  >
                    {workers.map((w) => (
                      <option key={w.user_id} value={String(w.user_id)}>
                        {w.full_name || w.username}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <span className={labelClass}>Quick Presets</span>
              <div className="flex flex-wrap gap-2">
                {SHIFT_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setEditorError(null);
                      setEditorForm((prev) => ({
                        ...prev,
                        shift_label: preset.label,
                        start_time: preset.start_time,
                        end_time: preset.end_time,
                      }));
                    }}
                    className={`px-3 min-h-10 rounded-md border text-xs font-semibold transition ${
                      editorForm.shift_label.trim().toLowerCase() ===
                      preset.label.toLowerCase()
                        ? "ring-2 ring-blue-500 " + shiftBadgeClass(preset.label)
                        : shiftBadgeClass(preset.label)
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="schedule-shift-label">
                Shift Label
              </label>
              <input
                id="schedule-shift-label"
                type="text"
                maxLength={50}
                value={editorForm.shift_label}
                onChange={(e) => {
                  setEditorError(null);
                  setEditorForm({ ...editorForm, shift_label: e.target.value });
                }}
                placeholder="e.g. Full Day, Half Day, Opening"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="schedule-start-time">
                  Start Time (optional)
                </label>
                <input
                  id="schedule-start-time"
                  type="time"
                  value={editorForm.start_time}
                  onChange={(e) =>
                    setEditorForm({ ...editorForm, start_time: e.target.value })
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="schedule-end-time">
                  End Time (optional)
                </label>
                <input
                  id="schedule-end-time"
                  type="time"
                  value={editorForm.end_time}
                  onChange={(e) =>
                    setEditorForm({ ...editorForm, end_time: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="schedule-notes">
                Notes (optional)
              </label>
              <input
                id="schedule-notes"
                type="text"
                maxLength={500}
                value={editorForm.notes}
                onChange={(e) => {
                  setEditorError(null);
                  setEditorForm({ ...editorForm, notes: e.target.value });
                }}
                placeholder="Shift instructions or branch notes"
                className={inputClass}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default Schedules;
