// pages/MyAttendance.jsx
import { useEffect, useMemo, useState } from "react";
import { Clock, LogIn, LogOut, Store } from "lucide-react";
import {
  alertClass,
  inputClass,
  labelClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";
import { useActiveShop } from "../hooks/useActiveShop";
import {
  defaultAttendanceRange,
  formatManilaDateTime,
  formatManilaTime,
  useMyAttendance,
} from "../hooks/useAttendance";

const formatElapsed = (startIso, nowMs) => {
  if (!startIso) return "0m";
  const startMs = new Date(startIso).getTime();
  if (Number.isNaN(startMs)) return "0m";
  const mins = Math.max(0, Math.floor((nowMs - startMs) / 60000));
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return hrs > 0 ? `${hrs}h ${rem}m` : `${rem}m`;
};

const MyAttendance = () => {
  const initialRange = useMemo(() => defaultAttendanceRange(14), []);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);

  const { shop } = useActiveShop();
  const {
    openShift,
    logs,
    isLoading,
    isFetching,
    error,
    mutationError,
    isClockingIn,
    isClockingOut,
    resetError,
    clockIn,
    clockOut,
  } = useMyAttendance({ from, to });

  const [clockInNotes, setClockInNotes] = useState("");
  const [breakMinutes, setBreakMinutes] = useState("0");
  const [clockOutNotes, setClockOutNotes] = useState("");
  const [actionError, setActionError] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!openShift) return undefined;
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [openShift]);

  const handleClockIn = async (e) => {
    e.preventDefault();
    if (isClockingIn) return;
    resetError();
    setActionError(null);
    setStatusMessage(null);

    const res = await clockIn({
      ...(clockInNotes.trim() ? { notes: clockInNotes.trim() } : {}),
    });
    if (res.ok) {
      setClockInNotes("");
      setStatusMessage("Clocked in for today.");
    } else {
      setActionError(res.message);
    }
  };

  const handleClockOut = async (e) => {
    e.preventDefault();
    if (isClockingOut) return;
    resetError();
    setActionError(null);
    setStatusMessage(null);

    const parsedBreak = breakMinutes === "" ? 0 : Number(breakMinutes);
    if (!Number.isInteger(parsedBreak) || parsedBreak < 0 || parsedBreak > 1440) {
      setActionError("Break minutes must be a whole number between 0 and 1440.");
      return;
    }

    const res = await clockOut({
      break_minutes: parsedBreak,
      ...(clockOutNotes.trim() ? { notes: clockOutNotes.trim() } : {}),
    });
    if (res.ok) {
      setBreakMinutes("0");
      setClockOutNotes("");
      const suggestion = res.data?.suggestion;
      setStatusMessage(
        suggestion
          ? `Clocked out (${suggestion.day_fraction} day, ${suggestion.ot_hours} OT hrs).`
          : "Clocked out."
      );
    } else {
      setActionError(res.message);
    }
  };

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
          Clock in and out for the active shop, and review your attendance history across all shops.
        </p>
      </div>

      {/* Active Shop Clock In / Clock Out Panel */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 dark:text-gray-100">
            <Store
              size={16}
              className="text-blue-600 dark:text-blue-400"
              aria-hidden="true"
            />
            <span>Active Shop: {shop?.name || "Current Shop"}</span>
          </div>

          {openShift ? (
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200">
              Shift Open · {formatElapsed(openShift.time_in, nowMs)}
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
              Not Clocked In
            </span>
          )}
        </div>

        {statusMessage && (
          <div
            role="status"
            className="rounded-md border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950 px-4 py-2 text-sm text-green-800 dark:text-green-200"
          >
            {statusMessage}
          </div>
        )}

        {(actionError || mutationError) && (
          <div role="alert" className={alertClass}>
            {actionError || mutationError}
          </div>
        )}

        {openShift ? (
          <form onSubmit={handleClockOut} className="space-y-4">
            <div className="rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 p-3 text-sm text-blue-900 dark:text-blue-200">
              Started <strong>{formatManilaDateTime(openShift.time_in)}</strong>{" "}
              ({openShift.work_date})
              {openShift.notes && (
                <span className="block text-xs mt-1 opacity-80">
                  Note: {openShift.notes}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="clock-out-break">
                  Break Minutes
                </label>
                <input
                  id="clock-out-break"
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  value={breakMinutes}
                  onChange={(e) => setBreakMinutes(e.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="clock-out-notes">
                  Shift Notes (optional)
                </label>
                <input
                  id="clock-out-notes"
                  type="text"
                  maxLength={500}
                  value={clockOutNotes}
                  onChange={(e) => setClockOutNotes(e.target.value)}
                  placeholder="Optional wrap-up notes"
                  className={inputClass}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isClockingOut}
              className={`${submitButtonClass("bg-red-600 hover:bg-red-700")} flex items-center justify-center gap-2 w-full sm:w-auto`}
            >
              <LogOut size={18} aria-hidden="true" />
              {isClockingOut ? "Clocking Out…" : "Clock Out"}
            </button>
          </form>
        ) : (
          <form
            onSubmit={handleClockIn}
            className="flex flex-col sm:flex-row sm:items-end gap-3"
          >
            <div className="flex-1">
              <label className={labelClass} htmlFor="clock-in-notes">
                Notes (optional)
              </label>
              <input
                id="clock-in-notes"
                type="text"
                maxLength={500}
                value={clockInNotes}
                onChange={(e) => setClockInNotes(e.target.value)}
                placeholder="Opening shift, handover notes, etc."
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={isClockingIn}
              className={`${submitButtonClass("bg-green-600 hover:bg-green-700")} flex items-center justify-center gap-2`}
            >
              <LogIn size={18} aria-hidden="true" />
              {isClockingIn ? "Clocking In…" : "Clock In"}
            </button>
          </form>
        )}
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
            onChange={(e) => setFrom(e.target.value)}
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
            onChange={(e) => setTo(e.target.value)}
            className={inputClass}
          />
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
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {logs.map((entry) => (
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
        )}
      </div>
    </div>
  );
};

export default MyAttendance;
