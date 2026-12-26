// pages/Attendance.jsx
import { useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Info,
  List,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import AttendanceCalendar from "../components/attendance/AttendanceCalendar";
import Modal from "../components/shared/Modal";
import Pagination from "../components/shared/Pagination";
import { pageSlice } from "../utils/sortRows";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  noticeClass,
  rowActionAccents,
  rowActionClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";
import { useActiveShop } from "../hooks/useActiveShop";
import { useFeedback } from "../context/FeedbackContext";
import {
  defaultAttendanceRange,
  formatManilaTime,
  fromManilaDateTimeLocal,
  manilaDateString,
  manilaMonthString,
  monthDateRange,
  suggestShiftMetrics,
  toManilaDateTimeLocal,
  useAttendance,
} from "../hooks/useAttendance";
import { shiftMonth } from "../hooks/useSchedules";

const DAY_FRACTION_PRESETS = [
  { label: "0 (Absent / Off)", value: "0" },
  { label: "0.5 (Half Day)", value: "0.5" },
  { label: "1 (Full Day)", value: "1" },
];

const LOGS_PER_PAGE = 20;

const sourceBadgeClass = (source) =>
  source === "manager"
    ? "bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200"
    : "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200";

const emptyFormFor = ({ shopId, defaultUserId, workDate }) => ({
  shop_id: shopId,
  user_id: defaultUserId,
  work_date: workDate,
  time_in: "",
  time_out: "",
  break_minutes: "60",
  day_fraction: "1",
  ot_hours: "0",
  fold_share_override: "",
  commission_overrides: {},
  notes: "",
});

const Attendance = () => {
  const {
    shopId: activeShopId,
    shop: activeShop,
    shops: sessionShops,
  } = useActiveShop();

  const initialRange = useMemo(() => defaultAttendanceRange(14), []);
  const today = useMemo(() => manilaDateString(), []);

  // View mode controls
  const [displayMode, setDisplayMode] = useState("calendar"); // "calendar" | "list"
  const [calendarMode, setCalendarMode] = useState("collective"); // "collective" | "shop" | "employee"
  const [month, setMonth] = useState(() => manilaMonthString());

  // Calendar filters
  const [selectedCalendarShopId, setSelectedCalendarShopId] = useState("");
  const [selectedCalendarWorkerId, setSelectedCalendarWorkerId] = useState("");
  const [collectiveShopFilter, setCollectiveShopFilter] = useState("");
  const [collectiveWorkerFilter, setCollectiveWorkerFilter] = useState("");

  // List filters
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [listScope, setListScope] = useState("shop"); // "shop" | "all"
  const [listPage, setListPage] = useState(1);

  const calendarRange = useMemo(() => monthDateRange(month), [month]);

  const queryParams =
    displayMode === "calendar"
      ? { from: calendarRange.from, to: calendarRange.to, scope: "all" }
      : { from, to, user_id: selectedUserId, scope: listScope };

  const {
    shops: apiShops,
    workers,
    logs,
    dailyFolds,
    dailyFoldsByShop,
    commissionTypes,
    hasFoldServices,
    hasCommissionServices,
    isLoading,
    isFetching,
    error,
    mutationError,
    isSaving,
    resetError,
    createAttendance,
    updateAttendance,
    deleteAttendance,
  } = useAttendance(queryParams);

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

  const resolvedCalendarShopId = useMemo(() => {
    if (
      selectedCalendarShopId &&
      availableShops.some((s) => String(s.id) === String(selectedCalendarShopId))
    ) {
      return String(selectedCalendarShopId);
    }
    if (
      activeShopId &&
      availableShops.some((s) => Number(s.id) === Number(activeShopId))
    ) {
      return String(activeShopId);
    }
    return availableShops[0] ? String(availableShops[0].id) : "";
  }, [selectedCalendarShopId, availableShops, activeShopId]);

  const resolvedCalendarWorkerId = useMemo(() => {
    if (
      selectedCalendarWorkerId &&
      workers.some(
        (w) => String(w.user_id) === String(selectedCalendarWorkerId)
      )
    ) {
      return String(selectedCalendarWorkerId);
    }
    return workers[0] ? String(workers[0].user_id) : "";
  }, [selectedCalendarWorkerId, workers]);

  const calendarLogs = useMemo(() => {
    if (displayMode !== "calendar") return logs;
    if (calendarMode === "shop") {
      if (!resolvedCalendarShopId) return [];
      const targetShop = Number(resolvedCalendarShopId);
      return logs.filter((row) => Number(row.shop_id) === targetShop);
    }
    if (calendarMode === "employee") {
      if (!resolvedCalendarWorkerId) return [];
      const targetWorker = Number(resolvedCalendarWorkerId);
      return logs.filter((row) => Number(row.user_id) === targetWorker);
    }
    // collective
    return logs.filter((row) => {
      if (
        collectiveShopFilter &&
        Number(row.shop_id) !== Number(collectiveShopFilter)
      ) {
        return false;
      }
      if (
        collectiveWorkerFilter &&
        Number(row.user_id) !== Number(collectiveWorkerFilter)
      ) {
        return false;
      }
      return true;
    });
  }, [
    displayMode,
    calendarMode,
    logs,
    resolvedCalendarShopId,
    resolvedCalendarWorkerId,
    collectiveShopFilter,
    collectiveWorkerFilter,
  ]);

  const {
    rows: pagedLogs,
    totalPages: listTotalPages,
    page: safeListPage,
  } = pageSlice(logs, listPage, LOGS_PER_PAGE);

  const [editorMode, setEditorMode] = useState(null); // "create" | "edit" | null
  const [editingRow, setEditingRow] = useState(null);
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState(null);
  const [suggestionHint, setSuggestionHint] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const { showSuccess, showError } = useFeedback();

  const openCreateModal = (prefill = {}) => {
    resetError();
    setFormError(null);
    setSuggestionHint(null);
    setEditingRow(null);

    const contextualWorker =
      displayMode === "calendar" && calendarMode === "employee"
        ? resolvedCalendarWorkerId
        : displayMode === "calendar" &&
            calendarMode === "collective" &&
            collectiveWorkerFilter
          ? collectiveWorkerFilter
          : selectedUserId;

    const contextualShop =
      displayMode === "calendar" && calendarMode === "shop"
        ? resolvedCalendarShopId
        : displayMode === "calendar" &&
            calendarMode === "collective" &&
            collectiveShopFilter
          ? collectiveShopFilter
          : String(activeShopId ?? availableShops[0]?.id ?? "");

    const defaultWorker =
      prefill.userId !== undefined && prefill.userId !== ""
        ? String(prefill.userId)
        : contextualWorker || (workers[0] ? String(workers[0].user_id) : "");

    const defaultShop =
      prefill.shopId !== undefined && prefill.shopId !== ""
        ? String(prefill.shopId)
        : contextualShop;

    setForm(
      emptyFormFor({
        shopId: defaultShop,
        defaultUserId: defaultWorker,
        workDate: prefill.workDate || today,
      })
    );
    setEditorMode("create");
  };

  const openEditModal = (row) => {
    resetError();
    setFormError(null);
    setSuggestionHint(null);
    setEditingRow(row);
    setForm({
      shop_id: String(row.shop_id ?? activeShopId ?? ""),
      user_id: String(row.user_id),
      work_date: row.work_date,
      time_in: toManilaDateTimeLocal(row.time_in),
      time_out: toManilaDateTimeLocal(row.time_out),
      break_minutes: String(row.break_minutes ?? 0),
      day_fraction: String(row.day_fraction ?? 1),
      ot_hours: String(row.ot_hours ?? 0),
      fold_share_override:
        row.fold_share_override !== null && row.fold_share_override !== undefined
          ? String(row.fold_share_override)
          : "",
      commission_overrides: Object.fromEntries(
        Object.entries(row.commission_overrides ?? {}).map(([k, v]) => [
          k,
          v === null || v === undefined ? "" : String(v),
        ])
      ),
      notes: row.notes ?? "",
    });
    setEditorMode("edit");
  };

  const closeEditorModal = () => {
    setEditorMode(null);
    setEditingRow(null);
    setForm(null);
    setFormError(null);
    setSuggestionHint(null);
  };

  const openDeleteModal = (row) => {
    resetError();
    setDeleteTarget(row);
    setDeleteReason("");
  };

  const handleSuggestMetrics = () => {
    if (!form) return;
    setFormError(null);
    const utcIn = fromManilaDateTimeLocal(form.time_in);
    const utcOut = fromManilaDateTimeLocal(form.time_out);
    if (!utcIn || !utcOut) {
      setFormError(
        "Enter both Time In and Time Out to suggest hours and day fraction."
      );
      return;
    }
    if (new Date(utcOut).getTime() < new Date(utcIn).getTime()) {
      setFormError("Time Out must be on or after Time In.");
      return;
    }
    const suggestion = suggestShiftMetrics({
      timeIn: utcIn,
      timeOut: utcOut,
      breakMinutes: Number(form.break_minutes) || 0,
    });
    if (!suggestion) return;
    setForm((prev) => ({
      ...prev,
      day_fraction: String(suggestion.day_fraction),
      ot_hours: String(suggestion.ot_hours),
    }));
    setSuggestionHint(
      `Suggested from ${suggestion.net_hours} net hrs: ${suggestion.day_fraction} day, ${suggestion.ot_hours} OT hrs.`
    );
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form || isSaving) return;
    setFormError(null);

    const utcIn = form.time_in ? fromManilaDateTimeLocal(form.time_in) : null;
    const utcOut = form.time_out ? fromManilaDateTimeLocal(form.time_out) : null;
    if (form.time_in && !utcIn) {
      setFormError("Time In is invalid.");
      return;
    }
    if (form.time_out && !utcOut) {
      setFormError("Time Out is invalid.");
      return;
    }
    if (
      utcIn &&
      utcOut &&
      new Date(utcOut).getTime() < new Date(utcIn).getTime()
    ) {
      setFormError("Time Out must be on or after Time In.");
      return;
    }
    if (!form.work_date) {
      setFormError("Work Date is required.");
      return;
    }

    const breakMinutes =
      form.break_minutes === "" ? 0 : Number(form.break_minutes);
    if (!Number.isInteger(breakMinutes) || breakMinutes < 0) {
      setFormError("Break minutes must be a whole number 0 or greater.");
      return;
    }

    const cleanedOverrides = {};
    for (const [code, val] of Object.entries(form.commission_overrides ?? {})) {
      if (val !== "" && val !== null && val !== undefined) {
        const n = Number(val);
        if (Number.isFinite(n) && n >= 0) {
          cleanedOverrides[code] = n;
        }
      }
    }

    const payload = {
      work_date: form.work_date,
      time_in: utcIn,
      time_out: utcOut,
      break_minutes: breakMinutes,
      ...(form.day_fraction !== ""
        ? { day_fraction: Number(form.day_fraction) }
        : {}),
      ...(form.ot_hours !== "" ? { ot_hours: Number(form.ot_hours) } : {}),
      ...(commissionTypes.length > 0
        ? {
            commission_overrides: cleanedOverrides,
            fold_share_override:
              cleanedOverrides.fold !== undefined ? cleanedOverrides.fold : null,
          }
        : {
            fold_share_override:
              form.fold_share_override !== ""
                ? Number(form.fold_share_override)
                : null,
          }),
      notes: form.notes.trim() || null,
    };

    if (editorMode === "create") {
      if (!form.user_id) {
        setFormError("Please select a worker.");
        return;
      }
      const includeShopId =
        form.shop_id && Number(form.shop_id) !== Number(activeShopId);
      const res = await createAttendance({
        ...payload,
        user_id: Number(form.user_id),
        ...(includeShopId ? { shop_id: Number(form.shop_id) } : {}),
      });
      if (res.ok) {
        showSuccess("Attendance log created.", "Attendance Logged");
        closeEditorModal();
      } else {
        setFormError(res.message);
      }
    } else if (editorMode === "edit" && editingRow) {
      const includeShopId =
        editingRow.shop_id &&
        Number(editingRow.shop_id) !== Number(activeShopId);
      const res = await updateAttendance(editingRow.id, {
        ...payload,
        ...(includeShopId ? { shop_id: Number(editingRow.shop_id) } : {}),
      });
      if (res.ok) {
        showSuccess("Attendance log updated.", "Attendance Updated");
        closeEditorModal();
      } else {
        setFormError(res.message);
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSaving) return;
    const targetShopId =
      deleteTarget.shop_id &&
      Number(deleteTarget.shop_id) !== Number(activeShopId)
        ? deleteTarget.shop_id
        : undefined;
    const res = await deleteAttendance(
      deleteTarget.id,
      deleteReason,
      targetShopId
    );
    if (res.ok) {
      showSuccess("Attendance log deleted.", "Attendance Deleted");
      setDeleteTarget(null);
      setDeleteReason("");
    } else {
      showError(res.message || "Could not delete attendance log.", "Delete Failed");
    }
  };

  const handleMonthChange = (nextMonth) => {
    if (!nextMonth || !/^\d{4}-\d{2}$/.test(nextMonth)) return;
    setMonth(nextMonth);
  };

  const previewFoldSummary =
    form && form.work_date
      ? (dailyFoldsByShop[`${form.shop_id}:${form.work_date}`] ??
        dailyFolds[form.work_date] ??
        null)
      : null;

  const shopOptions = availableShops;

  return (
    <div className="max-w-7xl mx-auto px-2 sm:px-4 py-4 sm:py-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <ClipboardList
              size={26}
              className="text-blue-600 dark:text-blue-400"
              aria-hidden="true"
            />
            Attendance & Daily Folds
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
            Review worker clock-ins, encode manual shifts, override day fractions or OT, and preview daily fold splits across shops.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          {/* Primary Calendar / List Toggle */}
          <div
            role="group"
            aria-label="Attendance display mode"
            className="inline-flex rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 p-0.5 shadow-sm"
          >
            <button
              type="button"
              onClick={() => {
                setDisplayMode("calendar");
                setListPage(1);
              }}
              aria-pressed={displayMode === "calendar"}
              className={`min-h-10 px-3 rounded-md text-sm font-medium flex items-center gap-1.5 transition ${
                displayMode === "calendar"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
              }`}
            >
              <CalendarDays size={16} aria-hidden="true" />
              Calendar
            </button>
            <button
              type="button"
              onClick={() => {
                setDisplayMode("list");
                setListPage(1);
              }}
              aria-pressed={displayMode === "list"}
              className={`min-h-10 px-3 rounded-md text-sm font-medium flex items-center gap-1.5 transition ${
                displayMode === "list"
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
              }`}
            >
              <List size={16} aria-hidden="true" />
              List
            </button>
          </div>

          <button
            type="button"
            onClick={() => openCreateModal()}
            disabled={workers.length === 0}
            className={`${submitButtonClass("bg-blue-600 hover:bg-blue-700")} flex items-center justify-center gap-2`}
          >
            <Plus size={18} aria-hidden="true" />
            Log Attendance
          </button>
        </div>
      </div>

      {/* Mode-specific Controls */}
      {displayMode === "calendar" ? (
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            {/* Calendar sub-mode tabs */}
            <div
              role="tablist"
              aria-label="Calendar view"
              className="inline-flex flex-wrap rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900/60 p-0.5 self-start"
            >
              {[
                { key: "collective", label: "Collective" },
                { key: "shop", label: "Per Shop" },
                { key: "employee", label: "Per Employee" },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={calendarMode === tab.key}
                  onClick={() => setCalendarMode(tab.key)}
                  className={`min-h-9 px-3 rounded-md text-sm font-medium transition ${
                    calendarMode === tab.key
                      ? "bg-white dark:bg-gray-800 text-blue-700 dark:text-blue-300 shadow-sm"
                      : "text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Month stepper */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleMonthChange(shiftMonth(month, -1))}
                aria-label="Previous month"
                className="min-h-10 px-3 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1 text-sm font-medium"
              >
                <ChevronLeft size={16} aria-hidden="true" />
                Prev
              </button>

              <input
                type="month"
                aria-label="Attendance month"
                value={month}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="min-h-10 px-3 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 text-sm font-medium"
              />

              <button
                type="button"
                onClick={() => handleMonthChange(shiftMonth(month, 1))}
                aria-label="Next month"
                className="min-h-10 px-3 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1 text-sm font-medium"
              >
                Next
                <ChevronRight size={16} aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => handleMonthChange(manilaMonthString())}
                className="min-h-10 px-3 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 text-sm font-medium"
              >
                Today
              </button>
            </div>
          </div>

          {/* Contextual dropdowns */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2 border-t border-gray-100 dark:border-gray-700/70">
            {calendarMode === "collective" && (
              <>
                <div>
                  <label
                    className={labelClass}
                    htmlFor="attendance-collective-shop"
                  >
                    Shop Filter
                  </label>
                  <select
                    id="attendance-collective-shop"
                    value={collectiveShopFilter}
                    onChange={(e) => setCollectiveShopFilter(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">All Accessible Shops</option>
                    {shopOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    className={labelClass}
                    htmlFor="attendance-collective-worker"
                  >
                    Worker Filter
                  </label>
                  <select
                    id="attendance-collective-worker"
                    value={collectiveWorkerFilter}
                    onChange={(e) => setCollectiveWorkerFilter(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">All Workers</option>
                    {workers.map((w) => (
                      <option key={w.user_id} value={w.user_id}>
                        {w.full_name || w.username}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {calendarMode === "shop" && (
              <div>
                <label className={labelClass} htmlFor="attendance-cal-shop">
                  Shop
                </label>
                <select
                  id="attendance-cal-shop"
                  value={resolvedCalendarShopId}
                  onChange={(e) => setSelectedCalendarShopId(e.target.value)}
                  className={inputClass}
                >
                  {shopOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {calendarMode === "employee" && (
              <div>
                <label className={labelClass} htmlFor="attendance-cal-worker">
                  Employee
                </label>
                <select
                  id="attendance-cal-worker"
                  value={resolvedCalendarWorkerId}
                  onChange={(e) => setSelectedCalendarWorkerId(e.target.value)}
                  className={inputClass}
                >
                  {workers.length === 0 ? (
                    <option value="">No workers available</option>
                  ) : (
                    workers.map((w) => (
                      <option key={w.user_id} value={w.user_id}>
                        {w.full_name || w.username}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* List Filters */
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className={labelClass} htmlFor="attendance-from">
              From Date
            </label>
            <input
              id="attendance-from"
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setListPage(1);
              }}
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="attendance-to">
              To Date
            </label>
            <input
              id="attendance-to"
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setListPage(1);
              }}
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="attendance-worker-filter">
              Worker
            </label>
            <select
              id="attendance-worker-filter"
              value={selectedUserId}
              onChange={(e) => {
                setSelectedUserId(e.target.value);
                setListPage(1);
              }}
              className={inputClass}
            >
              <option value="">All Workers</option>
              {workers.map((w) => (
                <option key={w.user_id} value={w.user_id}>
                  {w.full_name || w.username}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass} htmlFor="attendance-list-scope">
              Shop Scope
            </label>
            <select
              id="attendance-list-scope"
              value={listScope}
              onChange={(e) => {
                setListScope(e.target.value);
                setListPage(1);
              }}
              className={inputClass}
            >
              <option value="shop">Active Shop</option>
              <option value="all">All Accessible Shops</option>
            </select>
          </div>
        </div>
      )}

      {!isLoading && !hasCommissionServices && !hasFoldServices && (
        <div role="note" className={`${noticeClass} flex items-start gap-2`}>
          <Info size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            No services have commissions configured yet — edit Services or add
            commission types in Payroll → Commissions to enable automatic splits.
          </span>
        </div>
      )}

      {(error || mutationError) && (
        <div role="alert" className={alertClass}>
          {mutationError || error}
        </div>
      )}

      {/* Main Content: Calendar or List */}
      {displayMode === "calendar" ? (
        <AttendanceCalendar
          month={month}
          today={today}
          calendarMode={calendarMode}
          logs={calendarLogs}
          shops={shopOptions}
          dailyFolds={dailyFolds}
          dailyFoldsByShop={dailyFoldsByShop}
          selectedShopId={resolvedCalendarShopId}
          hasFoldServices={hasFoldServices}
          isLoading={isLoading}
          isFetching={isFetching}
          onEditLog={openEditModal}
          onDeleteLog={openDeleteModal}
          onAddForDate={(date) => openCreateModal({ workDate: date })}
        />
      ) : (
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
            <h2 className="font-semibold text-gray-800 dark:text-gray-100">
              Attendance Logs ({logs.length})
            </h2>
            {isFetching && !isLoading && (
              <span className="text-xs text-gray-500 dark:text-gray-400">
                Refreshing…
              </span>
            )}
          </div>

          {isLoading ? (
            <p className="py-12 text-center text-gray-500 dark:text-gray-400 animate-pulse">
              Loading attendance logs…
            </p>
          ) : logs.length === 0 ? (
            <p className="py-12 text-center text-gray-500 dark:text-gray-400 italic">
              No attendance logs found for {from} to {to}.
            </p>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden lg:block overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-900/70">
                    <tr className="text-left text-xs font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                      <th className="px-4 py-3">Worker</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Time In / Out</th>
                      <th className="px-4 py-3">Break</th>
                      <th className="px-4 py-3">Day</th>
                      <th className="px-4 py-3">OT</th>
                      <th className="px-4 py-3">Daily Folds &amp; Split</th>
                      <th className="px-4 py-3">Source</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                    {pagedLogs.map((row) => {
                      const displayName =
                        row.full_name || row.username || `#${row.user_id}`;
                      const hasOverride =
                        row.fold_share_override !== null &&
                        row.fold_share_override !== undefined;
                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-gray-50/60 dark:hover:bg-gray-700/30"
                        >
                          <td className="px-4 py-3">
                            <div className="font-semibold text-gray-900 dark:text-gray-100">
                              {displayName}
                            </div>
                            {listScope === "all" && row.shop_name && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                                {row.shop_name}
                              </span>
                            )}
                            {row.notes && (
                              <div className="text-xs text-gray-500 dark:text-gray-400 max-w-48 truncate">
                                {row.notes}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-gray-800 dark:text-gray-200">
                            {row.work_date}
                          </td>
                          <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                            {row.time_in || row.time_out ? (
                              <span className="flex items-center gap-1">
                                <Clock size={14} aria-hidden="true" />
                                {formatManilaTime(row.time_in)} –{" "}
                                {row.time_out ? (
                                  formatManilaTime(row.time_out)
                                ) : (
                                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                                    Open
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-xs text-gray-400 dark:text-gray-500">
                                Manual entry
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                            {row.break_minutes}m
                          </td>
                          <td className="px-4 py-3 font-semibold text-gray-900 dark:text-gray-100">
                            {row.day_fraction}
                          </td>
                          <td className="px-4 py-3 text-gray-800 dark:text-gray-200">
                            {row.ot_hours}h
                          </td>
                          <td className="px-4 py-3">
                            {Array.isArray(row.commissions) &&
                            row.commissions.length > 0 ? (
                              <div className="space-y-0.5 text-xs">
                                {row.commissions.map((c) => (
                                  <div
                                    key={c.code}
                                    className="flex items-center gap-1.5"
                                  >
                                    <span className="font-medium text-gray-900 dark:text-gray-100">
                                      {c.name}:{" "}
                                      {c.calc_mode === "fixed_amount"
                                        ? `₱${Number(c.effective_units ?? 0).toFixed(2)}`
                                        : c.effective_units}
                                    </span>
                                    {c.override !== null &&
                                      c.override !== undefined && (
                                        <span className="px-1 py-0.2 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                                          {c.split_mode === "manual"
                                            ? "Manual"
                                            : "Ovr"}
                                        </span>
                                      )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center gap-1.5 font-medium text-gray-900 dark:text-gray-100">
                                  <span>{row.effective_fold_share ?? 0} folds</span>
                                  {hasOverride && (
                                    <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                                      Override
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                  Auto: {row.auto_fold_share ?? 0} · Shop:{" "}
                                  {row.shop_day_folds ?? 0} ({row.on_duty_count ?? 0} on duty)
                                </div>
                              </>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold ${sourceBadgeClass(
                                row.source
                              )}`}
                            >
                              {row.source}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => openEditModal(row)}
                                aria-label={`Edit attendance for ${displayName} on ${row.work_date}`}
                                className={rowActionClass(rowActionAccents.blue)}
                              >
                                <Pencil size={14} aria-hidden="true" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => openDeleteModal(row)}
                                aria-label={`Delete attendance for ${displayName} on ${row.work_date}`}
                                className={rowActionClass(rowActionAccents.red)}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile/tablet cards */}
              <div className="lg:hidden divide-y divide-gray-200 dark:divide-gray-700">
                {pagedLogs.map((row) => {
                  const displayName =
                    row.full_name || row.username || `#${row.user_id}`;
                  const hasOverride =
                    row.fold_share_override !== null &&
                    row.fold_share_override !== undefined;
                  return (
                    <div key={row.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-gray-900 dark:text-gray-100">
                            {displayName}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span className="text-xs font-mono text-gray-500 dark:text-gray-400">
                              {row.work_date}
                            </span>
                            {listScope === "all" && row.shop_name && (
                              <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                                {row.shop_name}
                              </span>
                            )}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-semibold ${sourceBadgeClass(
                            row.source
                          )}`}
                        >
                          {row.source}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs text-gray-700 dark:text-gray-300">
                        <div>
                          <span className="text-gray-500 dark:text-gray-400">Time: </span>
                          {row.time_in || row.time_out
                            ? `${formatManilaTime(row.time_in)} – ${
                                row.time_out
                                  ? formatManilaTime(row.time_out)
                                  : "Open"
                              }`
                            : "Manual"}
                        </div>
                        <div>
                          <span className="text-gray-500 dark:text-gray-400">Break: </span>
                          {row.break_minutes}m
                        </div>
                        <div>
                          <span className="text-gray-500 dark:text-gray-400">Day / OT: </span>
                          {row.day_fraction}d · {row.ot_hours}h OT
                        </div>
                        <div>
                          <span className="text-gray-500 dark:text-gray-400">Folds: </span>
                          {row.effective_fold_share ?? 0}{" "}
                          {hasOverride
                            ? "(Override)"
                            : `(Auto: ${row.auto_fold_share ?? 0})`}
                        </div>
                      </div>

                      {row.notes && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {row.notes}
                        </p>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => openEditModal(row)}
                          className={rowActionClass(rowActionAccents.blue)}
                        >
                          <Pencil size={14} aria-hidden="true" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteModal(row)}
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

              {listTotalPages > 1 && (
                <div className="px-4 pb-4">
                  <Pagination
                    currentPage={safeListPage}
                    totalPages={listTotalPages}
                    onPageChange={setListPage}
                    totalItems={logs.length}
                    pageSize={LOGS_PER_PAGE}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal
        open={Boolean(editorMode && form)}
        onClose={closeEditorModal}
        title={
          editorMode === "edit"
            ? `Edit Attendance · ${editingRow?.full_name || editingRow?.username || ""}`
            : "Log Attendance"
        }
        accent="blue"
        size="xl"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              {editorMode === "edit" && editingRow && (
                <button
                  type="button"
                  onClick={() => {
                    const row = editingRow;
                    closeEditorModal();
                    openDeleteModal(row);
                  }}
                  disabled={isSaving}
                  className={`${rowActionClass(rowActionAccents.red)} w-full sm:w-auto justify-center`}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Delete
                </button>
              )}
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={closeEditorModal}
                disabled={isSaving}
                className={cancelButtonClass}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="attendance-editor-form"
                disabled={isSaving}
                className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
              >
                {isSaving
                  ? "Saving…"
                  : editorMode === "edit"
                    ? "Save Changes"
                    : "Save Attendance"}
              </button>
            </div>
          </div>
        }
      >
        {formError && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {formError}
          </div>
        )}

        {form && (
          <form
            id="attendance-editor-form"
            onSubmit={handleSave}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="att-shop">
                  Shop
                </label>
                <select
                  id="att-shop"
                  value={form.shop_id}
                  disabled={editorMode === "edit"}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, shop_id: e.target.value }))
                  }
                  className={inputClass}
                >
                  {shopOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  {!shopOptions.some(
                    (s) => String(s.id) === String(form.shop_id)
                  ) &&
                    form.shop_id && (
                      <option value={form.shop_id}>
                        {editingRow?.shop_name || `Shop #${form.shop_id}`}
                      </option>
                    )}
                </select>
              </div>

              <div>
                <label className={labelClass} htmlFor="att-worker">
                  Worker
                </label>
                <select
                  id="att-worker"
                  value={form.user_id}
                  disabled={editorMode === "edit"}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, user_id: e.target.value }))
                  }
                  className={inputClass}
                >
                  {workers.map((w) => (
                    <option key={w.user_id} value={w.user_id}>
                      {w.full_name || w.username}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="att-work-date">
                  Work Date
                </label>
                <input
                  id="att-work-date"
                  type="date"
                  required
                  value={form.work_date}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, work_date: e.target.value }))
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="att-break-minutes">
                  Break (minutes)
                </label>
                <input
                  id="att-break-minutes"
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  value={form.break_minutes}
                  onChange={(e) => {
                    setSuggestionHint(null);
                    setForm((prev) => ({
                      ...prev,
                      break_minutes: e.target.value,
                    }));
                  }}
                  className={inputClass}
                />
              </div>
            </div>

            {previewFoldSummary && (
              <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2 text-xs text-blue-900 dark:text-blue-200">
                Shop folds on {form.work_date}:{" "}
                <strong>{previewFoldSummary.shop_day_folds}</strong> across{" "}
                <strong>{previewFoldSummary.on_duty_count}</strong> on-duty
                workers
                {previewFoldSummary.auto_fold_share !== null &&
                  previewFoldSummary.auto_fold_share !== undefined && (
                    <>
                      {" "}
                      (auto split:{" "}
                      <strong>{previewFoldSummary.auto_fold_share}</strong>{" "}
                      folds/worker)
                    </>
                  )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="att-time-in">
                  Time In (optional)
                </label>
                <input
                  id="att-time-in"
                  type="datetime-local"
                  value={form.time_in}
                  onChange={(e) => {
                    setSuggestionHint(null);
                    setForm((prev) => ({ ...prev, time_in: e.target.value }));
                  }}
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="att-time-out">
                  Time Out (optional)
                </label>
                <input
                  id="att-time-out"
                  type="datetime-local"
                  value={form.time_out}
                  onChange={(e) => {
                    setSuggestionHint(null);
                    setForm((prev) => ({ ...prev, time_out: e.target.value }));
                  }}
                  className={inputClass}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleSuggestMetrics}
                disabled={!form.time_in || !form.time_out}
                className="min-h-11 px-3 py-2 rounded-md border border-indigo-200 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <Sparkles size={15} aria-hidden="true" />
                Suggest Hours/Fraction
              </button>

              {suggestionHint && (
                <span className="text-xs text-indigo-700 dark:text-indigo-300">
                  {suggestionHint}
                </span>
              )}
            </div>

            <div>
              <span className={labelClass}>Day Fraction Presets</span>
              <div className="flex flex-wrap gap-2 mb-2">
                {DAY_FRACTION_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        day_fraction: preset.value,
                      }))
                    }
                    className={`min-h-11 px-3 py-2 rounded-md border text-xs font-semibold transition ${
                      form.day_fraction === preset.value
                        ? "border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-900/50 dark:text-blue-200"
                        : "border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`grid grid-cols-1 ${
                commissionTypes.length > 0 ? "sm:grid-cols-2" : "sm:grid-cols-3"
              } items-end gap-4`}
            >
              <div>
                <label className={labelClass} htmlFor="att-day-fraction">
                  Day Fraction
                </label>
                <input
                  id="att-day-fraction"
                  type="number"
                  min={0}
                  max={9.99}
                  step="0.01"
                  value={form.day_fraction}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      day_fraction: e.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="att-ot-hours">
                  OT Hours
                </label>
                <input
                  id="att-ot-hours"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={form.ot_hours}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, ot_hours: e.target.value }))
                  }
                  className={inputClass}
                />
              </div>

              {commissionTypes.length === 0 && (
                <div>
                  <label className={labelClass} htmlFor="att-fold-override">
                    Fold Share Override (optional)
                  </label>
                  <input
                    id="att-fold-override"
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Auto split"
                    value={form.fold_share_override}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        fold_share_override: e.target.value,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
              )}
            </div>

            {commissionTypes.length > 0 && (
              <div>
                <span className={labelClass}>
                  Commission Overrides / Manual Triggers (optional)
                </span>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                  Leave blank for auto split. Overriding one worker subtracts
                  their share from the day&apos;s pool and splits the remainder
                  across the other on-duty workers.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
                  {commissionTypes.map((ct) => {
                    const existingEntry = editingRow?.commissions?.find(
                      (c) => c.code === ct.code
                    );
                    const val = form.commission_overrides?.[ct.code] ?? "";
                    const placeholder =
                      ct.split_mode === "manual"
                        ? ct.calc_mode === "fixed_amount"
                          ? "Manual ₱ (0)"
                          : "Manual units (0)"
                        : existingEntry
                          ? ct.calc_mode === "fixed_amount"
                            ? `Auto: ₱${Number(existingEntry.auto_share ?? 0).toFixed(2)}`
                            : `Auto: ${existingEntry.auto_share}`
                          : "Auto split";
                    return (
                      <div key={ct.code}>
                        <label
                          className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1"
                          htmlFor={`att-comm-${ct.code}`}
                        >
                          {ct.name} ({ct.unit_label})
                          {ct.split_mode === "manual" ? " · manual" : ""}
                        </label>
                        <input
                          id={`att-comm-${ct.code}`}
                          type="number"
                          min={0}
                          step="0.01"
                          placeholder={placeholder}
                          value={val}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              commission_overrides: {
                                ...(prev.commission_overrides ?? {}),
                                [ct.code]: e.target.value,
                              },
                              ...(ct.code === "fold"
                                ? { fold_share_override: e.target.value }
                                : {}),
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className={labelClass} htmlFor="att-notes">
                Notes (optional)
              </label>
              <input
                id="att-notes"
                type="text"
                maxLength={500}
                placeholder="Shift adjustments, late reason, or fold split note"
                value={form.notes}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, notes: e.target.value }))
                }
                className={inputClass}
              />
            </div>
          </form>
        )}
      </Modal>

      {/* Soft-Delete Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Attendance Log"
        accent="red"
        size="sm"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              disabled={isSaving}
              className={cancelButtonClass}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              disabled={isSaving}
              className={submitButtonClass("bg-red-600 hover:bg-red-700")}
            >
              {isSaving ? "Deleting…" : "Confirm Delete"}
            </button>
          </div>
        }
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Soft-delete attendance for{" "}
              <strong>
                {deleteTarget.full_name || deleteTarget.username}
              </strong>{" "}
              {deleteTarget.shop_name ? (
                <>
                  at <strong>{deleteTarget.shop_name}</strong>{" "}
                </>
              ) : null}
              on <strong>{deleteTarget.work_date}</strong>?
            </p>
            <div>
              <label className={labelClass} htmlFor="att-delete-reason">
                Reason (optional)
              </label>
              <input
                id="att-delete-reason"
                type="text"
                maxLength={255}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="e.g. Duplicate entry or wrong date"
                className={inputClass}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default Attendance;
