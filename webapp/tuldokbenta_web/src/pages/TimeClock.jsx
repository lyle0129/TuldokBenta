// pages/TimeClock.jsx
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, LogIn, LogOut, Search, Store } from "lucide-react";
import {
  alertClass,
  inputClass,
  labelClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";
import { useActiveShop } from "../hooks/useActiveShop";
import {
  formatManilaDateTime,
  formatManilaTime,
  useTimeClock,
} from "../hooks/useAttendance";

const DEFAULT_BREAK_MINUTES = "60";

const formatElapsed = (startIso, nowMs) => {
  if (!startIso) return "0m";
  const startMs = new Date(startIso).getTime();
  if (Number.isNaN(startMs)) return "0m";
  const mins = Math.max(0, Math.floor((nowMs - startMs) / 60000));
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return hrs > 0 ? `${hrs}h ${rem}m` : `${rem}m`;
};

const TimeClock = () => {
  const { shop } = useActiveShop();
  const {
    today,
    workers,
    logs,
    openShifts,
    isLoading,
    isFetching,
    error,
    mutationError,
    isClockingIn,
    isClockingOut,
    resetError,
    clockIn,
    clockOut,
  } = useTimeClock();

  const [search, setSearch] = useState("");
  const [shiftNote, setShiftNote] = useState("");
  const [breakByUser, setBreakByUser] = useState({});
  const [actionError, setActionError] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (openShifts.length === 0) return undefined;
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [openShifts.length]);

  const openByUserId = useMemo(() => {
    const map = new Map();
    for (const entry of openShifts) {
      map.set(entry.user_id, entry);
    }
    return map;
  }, [openShifts]);

  const completedTodayByUserId = useMemo(() => {
    const map = new Map();
    for (const entry of logs) {
      if (entry.work_date === today && entry.time_out) {
        map.set(entry.user_id, entry);
      }
    }
    return map;
  }, [logs, today]);

  const filteredWorkers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return workers;
    return workers.filter((worker) => {
      const label = (worker.full_name || "").toLowerCase();
      const uname = (worker.username || "").toLowerCase();
      return label.includes(term) || uname.includes(term);
    });
  }, [workers, search]);

  const handleClockIn = async (worker) => {
    if (isClockingIn || isClockingOut) return;
    resetError();
    setActionError(null);
    setStatusMessage(null);

    const displayName = worker.full_name || worker.username;
    const res = await clockIn({
      user_id: worker.user_id,
      ...(shiftNote.trim() ? { notes: shiftNote.trim() } : {}),
    });
    if (res.ok) {
      setShiftNote("");
      setStatusMessage(`${displayName} clocked in.`);
    } else {
      setActionError(res.message);
    }
  };

  const handleClockOut = async (shift) => {
    if (isClockingIn || isClockingOut) return;
    resetError();
    setActionError(null);
    setStatusMessage(null);

    const rawBreak = breakByUser[shift.user_id] ?? DEFAULT_BREAK_MINUTES;
    const parsedBreak = rawBreak === "" ? 0 : Number(rawBreak);
    if (!Number.isInteger(parsedBreak) || parsedBreak < 0 || parsedBreak > 1440) {
      setActionError("Break minutes must be a whole number between 0 and 1440.");
      return;
    }

    const displayName = shift.full_name || shift.username || `Worker #${shift.user_id}`;
    const res = await clockOut({
      user_id: shift.user_id,
      break_minutes: parsedBreak,
      ...(shiftNote.trim() ? { notes: shiftNote.trim() } : {}),
    });

    if (res.ok) {
      setShiftNote("");
      setBreakByUser((prev) => {
        const copy = { ...prev };
        delete copy[shift.user_id];
        return copy;
      });
      const suggestion = res.data?.suggestion;
      setStatusMessage(
        suggestion
          ? `${displayName} clocked out (${suggestion.day_fraction} day, ${suggestion.ot_hours} OT hrs).`
          : `${displayName} clocked out.`
      );
    } else {
      setActionError(res.message);
    }
  };

  const isBusy = isClockingIn || isClockingOut;

  return (
    <div className="max-w-5xl mx-auto px-2 sm:px-4 py-4 sm:py-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <Clock
              size={26}
              className="text-blue-600 dark:text-blue-400"
              aria-hidden="true"
            />
            Shop Time Clock
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
            One-tap clock in and clock out for staff physically at the shop.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
            <Store size={14} aria-hidden="true" />
            {shop?.name || "Current Shop"}
          </span>
          <span className="px-3 py-1.5 rounded-full bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200 border border-gray-200 dark:border-gray-700 font-mono">
            {today}
          </span>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="rounded-md border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950 px-4 py-2.5 text-sm text-green-800 dark:text-green-200"
        >
          {statusMessage}
        </div>
      )}

      {(error || actionError || mutationError) && (
        <div role="alert" className={alertClass}>
          {actionError || mutationError || error}
        </div>
      )}

      {/* Quick search + optional note */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className={labelClass} htmlFor="time-clock-search">
            Find Worker
          </label>
          <div className="relative">
            <Search
              size={16}
              aria-hidden="true"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
            />
            <input
              id="time-clock-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or @username"
              className={`${inputClass} pl-9`}
            />
          </div>
        </div>

        <div>
          <label className={labelClass} htmlFor="time-clock-notes">
            Optional Shift Note
          </label>
          <input
            id="time-clock-notes"
            type="text"
            maxLength={500}
            value={shiftNote}
            onChange={(e) => setShiftNote(e.target.value)}
            placeholder="Applied to next clock in or clock out"
            className={inputClass}
          />
        </div>
      </div>

      {/* Currently Clocked In */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Currently Clocked In ({openShifts.length})
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}
        </div>

        {isLoading ? (
          <p className="py-8 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading shop time clock…
          </p>
        ) : openShifts.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            Nobody is currently clocked in at {shop?.name || "this shop"}.
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {openShifts.map((shift) => {
              const displayName =
                shift.full_name || shift.username || `Worker #${shift.user_id}`;
              return (
                <li
                  key={shift.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-base text-gray-900 dark:text-gray-100">
                        {displayName}
                      </span>
                      {shift.username && (
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          @{shift.username}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200">
                        On Duty · {formatElapsed(shift.time_in, nowMs)}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-300">
                      Clocked in {formatManilaDateTime(shift.time_in)} ({shift.work_date})
                      {shift.notes ? ` · ${shift.notes}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <label
                        htmlFor={`kiosk-break-${shift.user_id}`}
                        className="text-xs font-medium text-gray-600 dark:text-gray-300"
                      >
                        Break (min)
                      </label>
                      <input
                        id={`kiosk-break-${shift.user_id}`}
                        type="number"
                        min={0}
                        max={1440}
                        step={1}
                        aria-label={`Break minutes for ${displayName}`}
                        value={breakByUser[shift.user_id] ?? DEFAULT_BREAK_MINUTES}
                        onChange={(e) =>
                          setBreakByUser((prev) => ({
                            ...prev,
                            [shift.user_id]: e.target.value,
                          }))
                        }
                        className="w-20 min-h-11 px-2.5 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-800 dark:text-gray-100"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Clock out ${displayName}`}
                      onClick={() => handleClockOut(shift)}
                      className={`${submitButtonClass(
                        "bg-red-600 hover:bg-red-700"
                      )} flex items-center gap-1.5`}
                    >
                      <LogOut size={16} aria-hidden="true" />
                      Clock Out
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* One-Tap Worker Clock In Grid */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Workers ({filteredWorkers.length})
          </h2>
        </div>

        {isLoading ? (
          <p className="py-8 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading workers…
          </p>
        ) : filteredWorkers.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            {workers.length === 0
              ? "No active worker accounts found."
              : "No workers match your search."}
          </p>
        ) : (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredWorkers.map((worker) => {
              const displayName = worker.full_name || worker.username;
              const openShift = openByUserId.get(worker.user_id);
              const completed = completedTodayByUserId.get(worker.user_id);

              return (
                <div
                  key={worker.user_id}
                  className="p-3.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/40 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-gray-900 dark:text-gray-100 truncate">
                      {displayName}
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400 truncate">
                      @{worker.username}
                    </div>
                    {openShift && (
                      <div className="text-[11px] font-medium text-green-700 dark:text-green-300 mt-1">
                        In at {formatManilaTime(openShift.time_in)}
                      </div>
                    )}
                    {!openShift && completed && (
                      <div className="text-[11px] text-gray-600 dark:text-gray-300 mt-1 flex items-center gap-1">
                        <CheckCircle2 size={12} aria-hidden="true" />
                        {formatManilaTime(completed.time_in)}–
                        {formatManilaTime(completed.time_out)}
                      </div>
                    )}
                  </div>

                  {openShift ? (
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200 whitespace-nowrap">
                      On Duty
                    </span>
                  ) : completed ? (
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200 whitespace-nowrap">
                      Done Today
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Clock in ${displayName}`}
                      onClick={() => handleClockIn(worker)}
                      className="min-h-11 px-3.5 rounded-md bg-green-600 hover:bg-green-700 text-white text-sm font-medium transition-colors disabled:opacity-60 flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <LogIn size={16} aria-hidden="true" />
                      Clock In
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Today's Shop Attendance Log */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Today&apos;s Shop Log ({logs.length})
          </h2>
        </div>

        {logs.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            No clock-ins recorded for {today} yet.
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {logs.map((entry) => {
              const displayName =
                entry.full_name || entry.username || `Worker #${entry.user_id}`;
              return (
                <li
                  key={entry.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                        {displayName}
                      </span>
                      <span className="font-mono text-xs text-gray-500 dark:text-gray-400">
                        {entry.work_date}
                      </span>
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
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};

export default TimeClock;
