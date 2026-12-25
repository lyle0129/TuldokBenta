// hooks/useSchedules.js
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  bulkUpdateSchedules as bulkUpdateSchedulesApi,
  getMySchedules,
  getSchedules,
} from "../api";
import { queryKeys, staleTimes } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Returns local calendar `YYYY-MM` for the given Date. */
export const currentMonthString = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
};

/** Returns local calendar `YYYY-MM-DD` for the given Date. */
export const todayIsoString = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

/** Shifts a `YYYY-MM` string by `delta` months. */
export const shiftMonth = (monthStr, delta) => {
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr || "");
  const now = new Date();
  const baseYear = match ? Number(match[1]) : now.getFullYear();
  const baseMonth = match ? Number(match[2]) - 1 : now.getMonth();
  const d = new Date(Date.UTC(baseYear, baseMonth + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** Builds ordered day descriptors for a `YYYY-MM` month using UTC calendar math. */
export const buildMonthDays = (monthStr) => {
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr || "");
  if (!match) return [];
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  if (monthNum < 1 || monthNum > 12) return [];
  const count = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const days = [];
  for (let day = 1; day <= count; day += 1) {
    const dd = String(day).padStart(2, "0");
    const date = `${monthStr}-${dd}`;
    const weekdayIndex = new Date(Date.UTC(year, monthNum - 1, day)).getUTCDay();
    days.push({
      date,
      day,
      weekdayIndex,
      weekdayShort: WEEKDAYS[weekdayIndex],
      isWeekend: weekdayIndex === 0 || weekdayIndex === 6,
    });
  }
  return days;
};

/** Formats `"2026-12"` as `"December 2026"`. */
export const formatMonthHeading = (monthStr) => {
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr || "");
  if (!match) return monthStr || "";
  const monthName = MONTH_NAMES[Number(match[2]) - 1];
  return monthName ? `${monthName} ${match[1]}` : monthStr;
};

/** Formats `start_time` / `end_time` strings (`HH:MM:SS` -> `HH:MM`). */
export const formatTimeRange = (startTime, endTime) => {
  const s = startTime ? String(startTime).slice(0, 5) : "";
  const e = endTime ? String(endTime).slice(0, 5) : "";
  if (s && e) return `${s}–${e}`;
  if (s) return `From ${s}`;
  if (e) return `Until ${e}`;
  return "";
};

/**
 * Manager / super_admin monthly duty schedule hook.
 * Supports `scope: "shop"` (default) and `scope: "all"` (all accessible shops).
 *
 * @param {string} month YYYY-MM
 * @param {{ scope?: "shop" | "all", shop_id?: string | number }} [options]
 */
export const useSchedules = (month, { scope = "shop", shop_id = "" } = {}) => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const normalizedScope = scope === "all" ? "all" : "shop";
  const normalizedShopId =
    shop_id !== undefined && shop_id !== null ? String(shop_id) : "";
  const cacheBucket =
    normalizedScope === "shop" && !normalizedShopId
      ? month
      : `${month}:${normalizedScope}:${normalizedShopId}`;
  const key = queryKeys.schedules(shopId, cacheBucket);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      getSchedules({
        month,
        scope: normalizedScope,
        shop_id: normalizedShopId,
        signal,
      }),
    staleTime: staleTimes.schedules,
    enabled: Boolean(shopId && month),
  });

  const bulkMutation = useMutation({
    mutationFn: (payload) => bulkUpdateSchedulesApi(payload),
    onSuccess: () =>
      shopId
        ? Promise.all([
            queryClient.invalidateQueries({ queryKey: ["schedules", shopId] }),
            queryClient.invalidateQueries({ queryKey: ["mySchedules", shopId] }),
          ])
        : Promise.resolve(),
  });

  const saveSchedules = async (payload) => {
    bulkMutation.reset();
    try {
      const result = await bulkMutation.mutateAsync(payload);
      return { ok: true, data: result };
    } catch (err) {
      return {
        ok: false,
        message: err?.message || "Could not save duty schedule.",
      };
    }
  };

  return {
    data: data ?? null,
    shops: data?.shops ?? [],
    workers: data?.workers ?? [],
    schedules: data?.schedules ?? [],
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError: bulkMutation.error?.message ?? null,
    isSaving: bulkMutation.isPending,
    resetError: () => bulkMutation.reset(),
    saveSchedules,
  };
};

/**
 * Read-only monthly duty schedule hook for the signed-in user in the active shop.
 *
 * @param {string} month YYYY-MM
 */
export const useMySchedules = (month) => {
  const shopId = useActiveShopId();
  const key = queryKeys.mySchedules(shopId, month);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getMySchedules({ month, signal }),
    staleTime: staleTimes.schedules,
    enabled: Boolean(shopId && month),
  });

  return {
    data: data ?? null,
    schedules: data?.schedules ?? [],
    isLoading,
    isFetching,
    error: error?.message ?? null,
  };
};
