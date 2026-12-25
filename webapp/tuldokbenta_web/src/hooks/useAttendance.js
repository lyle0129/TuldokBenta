// hooks/useAttendance.js
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clockIn as clockInApi,
  clockOut as clockOutApi,
  createAttendance as createAttendanceApi,
  deleteAttendance as deleteAttendanceApi,
  getAttendance,
  getMyAttendance,
  getTimeClock,
  updateAttendance as updateAttendanceApi,
} from "../api";
import { queryKeys, staleTimes } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

export const SHOP_TIMEZONE = "Asia/Manila";

const round2 = (n) => {
  const r = Math.round(Number(n) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
};

/** Returns `YYYY-MM-DD` in `Asia/Manila` for the given `Date`. */
export const manilaDateString = (date = new Date()) => {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: SHOP_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fall back to local calendar date.
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

/** Returns `YYYY-MM` in `Asia/Manila` for the given `Date`. */
export const manilaMonthString = (date = new Date()) =>
  manilaDateString(date).slice(0, 7);

/** Returns `{ from, to }` covering the full calendar month `YYYY-MM`. */
export const monthDateRange = (monthStr) => {
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr || "");
  if (!match) return defaultAttendanceRange(14);
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return defaultAttendanceRange(14);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${monthStr}-01`,
    to: `${monthStr}-${String(lastDay).padStart(2, "0")}`,
  };
};

/** Shifts an ISO `YYYY-MM-DD` date by `deltaDays`. */
export const shiftIsoDate = (isoDate, deltaDays) => {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
};

/** Default `[from, to]` range ending today in `Asia/Manila`. */
export const defaultAttendanceRange = (days = 14, now = new Date()) => {
  const to = manilaDateString(now);
  const from = shiftIsoDate(to, -(days - 1));
  return { from, to };
};

/**
 * Converts a UTC ISO timestamp to `YYYY-MM-DDTHH:mm` in `Asia/Manila`
 * for `<input type="datetime-local">`.
 */
export const toManilaDateTimeLocal = (isoValue) => {
  if (!isoValue) return "";
  const d = new Date(isoValue);
  if (Number.isNaN(d.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: SHOP_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t)?.value;
    const hour = get("hour") === "24" ? "00" : get("hour");
    return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
  } catch {
    return d.toISOString().slice(0, 16);
  }
};

/**
 * Converts a `YYYY-MM-DDTHH:mm` `Asia/Manila` (+08:00) string to a UTC ISO string.
 */
export const fromManilaDateTimeLocal = (localValue) => {
  if (!localValue || typeof localValue !== "string") return null;
  const trimmed = localValue.trim();
  if (!trimmed) return null;
  const normalized =
    trimmed.length === 16 ? `${trimmed}:00+08:00` : `${trimmed}+08:00`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Formats a UTC timestamp in `Asia/Manila` for display. */
export const formatManilaTime = (isoValue) => {
  if (!isoValue) return "—";
  const d = new Date(isoValue);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: SHOP_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
};

/** Formats a UTC timestamp with short date + time in `Asia/Manila`. */
export const formatManilaDateTime = (isoValue) => {
  if (!isoValue) return "—";
  const d = new Date(isoValue);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: SHOP_TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
};

/**
 * Client-side preview matching `computeShiftSuggestion` (ADR-004 §4) for the
 * Manager Attendance modal's "Suggest Hours/Fraction" helper button.
 */
export const suggestShiftMetrics = ({
  timeIn,
  timeOut,
  breakMinutes = 0,
  standardShiftHours = 8,
  halfDayThresholdHours = 4,
}) => {
  if (!timeIn || !timeOut) return null;
  const inDate = new Date(timeIn);
  const outDate = new Date(timeOut);
  if (Number.isNaN(inDate.getTime()) || Number.isNaN(outDate.getTime())) {
    return null;
  }
  const breakMins = Math.max(0, Number(breakMinutes) || 0);
  const netHours = Math.max(
    0,
    (outDate.getTime() - inDate.getTime()) / 3600000 - breakMins / 60
  );
  if (netHours <= 0) {
    return { net_hours: 0, day_fraction: 0, ot_hours: 0 };
  }
  if (netHours <= halfDayThresholdHours) {
    return { net_hours: round2(netHours), day_fraction: 0.5, ot_hours: 0 };
  }
  return {
    net_hours: round2(netHours),
    day_fraction: 1,
    ot_hours: round2(Math.max(0, netHours - standardShiftHours)),
  };
};

/**
 * Manager / super_admin attendance roster & mutation hook.
 * Supports `scope: "shop"` (default) and `scope: "all"` (all accessible shops).
 */
export const useAttendance = ({
  from,
  to,
  user_id = "",
  scope = "shop",
  shop_id = "",
} = {}) => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const filters = {
    from,
    to,
    user_id: user_id || "",
    scope: scope === "all" ? "all" : "shop",
    shop_id: shop_id !== undefined && shop_id !== null ? String(shop_id) : "",
  };
  const key = queryKeys.attendanceList(shopId, filters);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      getAttendance({
        from,
        to,
        user_id,
        scope: filters.scope,
        shop_id: filters.shop_id,
        signal,
      }),
    staleTime: staleTimes.attendance,
    enabled: Boolean(shopId && from && to),
  });

  const invalidateAttendance = () =>
    shopId
      ? Promise.all([
          queryClient.invalidateQueries({ queryKey: ["attendance", shopId] }),
          queryClient.invalidateQueries({ queryKey: ["myAttendance", shopId] }),
          queryClient.invalidateQueries({ queryKey: ["timeClock", shopId] }),
        ])
      : Promise.resolve();

  const createMutation = useMutation({
    mutationFn: (payload) => createAttendanceApi(payload),
    onSuccess: invalidateAttendance,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }) => updateAttendanceApi(id, updates),
    onSuccess: invalidateAttendance,
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason, targetShopId }) =>
      deleteAttendanceApi(id, reason, targetShopId),
    onSuccess: invalidateAttendance,
  });

  const resetError = () => {
    createMutation.reset();
    updateMutation.reset();
    deleteMutation.reset();
  };

  const wrap = async (fn, fallback) => {
    resetError();
    try {
      const result = await fn();
      return { ok: true, data: result };
    } catch (err) {
      return { ok: false, message: err?.message || fallback };
    }
  };

  return {
    data: data ?? null,
    shops: data?.shops ?? [],
    workers: data?.workers ?? [],
    logs: data?.logs ?? [],
    dailyFolds: data?.daily_folds ?? {},
    dailyFoldsByShop: data?.daily_folds_by_shop ?? {},
    dailyCommissions: data?.daily_commissions ?? {},
    commissionTypes: data?.commission_types ?? [],
    hasFoldServices: data?.has_fold_services ?? true,
    hasCommissionServices:
      data?.has_commission_services ?? data?.has_fold_services ?? true,
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError:
      createMutation.error?.message ||
      updateMutation.error?.message ||
      deleteMutation.error?.message ||
      null,
    isSaving:
      createMutation.isPending ||
      updateMutation.isPending ||
      deleteMutation.isPending,
    resetError,
    createAttendance: (payload) =>
      wrap(
        () => createMutation.mutateAsync(payload),
        "Could not log attendance."
      ),
    updateAttendance: (id, updates) =>
      wrap(
        () => updateMutation.mutateAsync({ id, updates }),
        "Could not update attendance."
      ),
    deleteAttendance: (id, reason, targetShopId) =>
      wrap(
        () => deleteMutation.mutateAsync({ id, reason, targetShopId }),
        "Could not delete attendance log."
      ),
  };
};

/**
 * Read-only worker personal attendance history across all shops.
 */
export const useMyAttendance = ({ from, to } = {}) => {
  const shopId = useActiveShopId();
  const key = queryKeys.myAttendance(shopId, { from, to });

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getMyAttendance({ from, to, signal }),
    staleTime: staleTimes.attendance,
    enabled: Boolean(shopId && from && to),
  });

  return {
    data: data ?? null,
    logs: data?.logs ?? [],
    isLoading,
    isFetching,
    error: error?.message ?? null,
  };
};

/**
 * Shop-phone Time Clock kiosk hook: fetches active workers & today's/open
 * shifts for the active shop, plus one-tap clockIn/clockOut mutations.
 */
export const useTimeClock = () => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const key = queryKeys.timeClock(shopId);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getTimeClock({ signal }),
    staleTime: staleTimes.attendance,
    enabled: Boolean(shopId),
  });

  const invalidateAttendance = () =>
    shopId
      ? Promise.all([
          queryClient.invalidateQueries({ queryKey: ["timeClock", shopId] }),
          queryClient.invalidateQueries({ queryKey: ["attendance", shopId] }),
          queryClient.invalidateQueries({ queryKey: ["myAttendance", shopId] }),
        ])
      : Promise.resolve();

  const clockInMutation = useMutation({
    mutationFn: (payload) => clockInApi(payload),
    onSuccess: invalidateAttendance,
  });

  const clockOutMutation = useMutation({
    mutationFn: (payload) => clockOutApi(payload),
    onSuccess: invalidateAttendance,
  });

  const resetError = () => {
    clockInMutation.reset();
    clockOutMutation.reset();
  };

  const wrap = async (fn, fallback) => {
    resetError();
    try {
      const result = await fn();
      return { ok: true, data: result };
    } catch (err) {
      return { ok: false, message: err?.message || fallback };
    }
  };

  const logs = data?.logs ?? [];
  const openShifts = logs.filter((entry) => entry.time_in && !entry.time_out);

  return {
    data: data ?? null,
    today: data?.today ?? manilaDateString(),
    kioskConfigured: data?.kiosk_configured ?? true,
    workers: data?.workers ?? [],
    logs,
    openShifts,
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError:
      clockInMutation.error?.message ||
      clockOutMutation.error?.message ||
      null,
    isClockingIn: clockInMutation.isPending,
    isClockingOut: clockOutMutation.isPending,
    resetError,
    clockIn: (payload) =>
      wrap(() => clockInMutation.mutateAsync(payload), "Could not clock in."),
    clockOut: (payload) =>
      wrap(() => clockOutMutation.mutateAsync(payload), "Could not clock out."),
  };
};
