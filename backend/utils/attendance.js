import { isValidIsoDate, parsePositiveIntId } from "./workforce.js";
import { parseJsonObject, validateCommissionOverrides } from "./commissions.js";

/**
 * Pure validators, timezone helpers, shift suggestion math, and fold-split
 * helpers for attendance tracking (ADR-004).
 */

export const DEFAULT_SHOP_TIMEZONE = "Asia/Manila";
export const MAX_ATTENDANCE_RANGE_DAYS = 366;
export const MAX_BREAK_MINUTES = 1440;
export const MAX_DAY_FRACTION = 9.99;
export const MAX_OT_HOURS = 100;
export const MAX_FOLD_SHARE_OVERRIDE = 999999.99;
export const MAX_ATTENDANCE_NOTES_LENGTH = 500;
export const MAX_DELETE_REASON_LENGTH = 255;

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

export const round2 = (n) => {
  const rounded = Math.round(Number(n) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const parseStrictNumber = (raw) => {
  if (
    raw === null ||
    raw === undefined ||
    typeof raw === "boolean" ||
    typeof raw === "object"
  ) {
    return null;
  }
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

const BARE_PG_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/**
 * Parses a Date, ISO-8601 string, or bare PostgreSQL UTC TIMESTAMP string into
 * a UTC `Date` instance, returning `null` if invalid or empty.
 */
export function toUtcDate(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const normalized = BARE_PG_TIMESTAMP_RE.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formats a Date or timestamp string as a canonical UTC ISO-8601 string.
 */
export function toUtcIso(value) {
  const d = toUtcDate(value);
  return d ? d.toISOString() : null;
}

/**
 * Returns the calendar `YYYY-MM-DD` in `timeZone` for the given `Date`.
 */
export function localDateInTimeZone(
  date = new Date(),
  timeZone = DEFAULT_SHOP_TIMEZONE
) {
  const d = toUtcDate(date) ?? new Date();
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    const day = parts.find((part) => part.type === "day")?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fall back to UTC if the runtime does not recognize the time zone.
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Shifts a `YYYY-MM-DD` calendar date by `deltaDays` using UTC date math.
 */
export function shiftIsoDate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Validates and resolves an attendance `[from, to]` date range.
 */
export function parseDateRange(
  { from, to } = {},
  {
    shopTimezone = DEFAULT_SHOP_TIMEZONE,
    now = () => new Date(),
    defaultDays = 14,
  } = {}
) {
  const today = localDateInTimeZone(now(), shopTimezone);

  let resolvedFrom = from;
  let resolvedTo = to;

  if (resolvedFrom === undefined || resolvedFrom === "") {
    resolvedFrom = undefined;
  }
  if (resolvedTo === undefined || resolvedTo === "") {
    resolvedTo = undefined;
  }

  if (resolvedFrom === undefined && resolvedTo === undefined) {
    resolvedTo = today;
    resolvedFrom = shiftIsoDate(today, -(defaultDays - 1));
  } else if (resolvedFrom !== undefined && resolvedTo === undefined) {
    if (!isValidIsoDate(resolvedFrom)) {
      throw badRequest("from must be a valid YYYY-MM-DD date");
    }
    resolvedTo = resolvedFrom > today ? resolvedFrom : today;
  } else if (resolvedFrom === undefined && resolvedTo !== undefined) {
    if (!isValidIsoDate(resolvedTo)) {
      throw badRequest("to must be a valid YYYY-MM-DD date");
    }
    resolvedFrom = shiftIsoDate(resolvedTo, -(defaultDays - 1));
  } else {
    if (!isValidIsoDate(resolvedFrom)) {
      throw badRequest("from must be a valid YYYY-MM-DD date");
    }
    if (!isValidIsoDate(resolvedTo)) {
      throw badRequest("to must be a valid YYYY-MM-DD date");
    }
  }

  if (resolvedFrom > resolvedTo) {
    throw badRequest("from date must be on or before to date");
  }

  const [fy, fm, fd] = resolvedFrom.split("-").map(Number);
  const [ty, tm, td] = resolvedTo.split("-").map(Number);
  const spanDays =
    Math.round(
      (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000
    ) + 1;

  if (spanDays > MAX_ATTENDANCE_RANGE_DAYS) {
    throw badRequest(
      `Date range cannot exceed ${MAX_ATTENDANCE_RANGE_DAYS} days`
    );
  }

  return { from: resolvedFrom, to: resolvedTo };
}

/**
 * ADR-004 §4 auto-suggestion for `day_fraction` & `ot_hours` from timestamps:
 * - netHours = max(0, (time_out - time_in) / 3600000 - break_minutes / 60)
 * - netHours === 0 => day_fraction = 0, ot_hours = 0
 * - netHours <= half_day_threshold_hours => day_fraction = 0.50, ot_hours = 0
 * - else => day_fraction = 1.00, ot_hours = round2(max(0, netHours - standard_shift_hours))
 */
export function computeShiftSuggestion({
  time_in,
  time_out,
  break_minutes = 0,
  standard_shift_hours = 8,
  half_day_threshold_hours = 4,
}) {
  const inDate = toUtcDate(time_in);
  const outDate = toUtcDate(time_out);
  if (!inDate || !outDate) {
    throw badRequest("Both time_in and time_out must be valid timestamps");
  }

  const breakMins = Number(break_minutes) || 0;
  const standardHours = Number(standard_shift_hours);
  const halfDayThreshold = Number(half_day_threshold_hours);

  const safeStandard =
    Number.isFinite(standardHours) && standardHours > 0 ? standardHours : 8;
  const safeHalfThreshold =
    Number.isFinite(halfDayThreshold) && halfDayThreshold >= 0
      ? halfDayThreshold
      : 4;

  const netHours = Math.max(
    0,
    (outDate.getTime() - inDate.getTime()) / 3600000 - breakMins / 60
  );

  if (netHours <= 0) {
    return { net_hours: 0, day_fraction: 0, ot_hours: 0 };
  }
  if (netHours <= safeHalfThreshold) {
    return {
      net_hours: round2(netHours),
      day_fraction: 0.5,
      ot_hours: 0,
    };
  }
  return {
    net_hours: round2(netHours),
    day_fraction: 1,
    ot_hours: round2(Math.max(0, netHours - safeStandard)),
  };
}

/**
 * Parses `items` JSONB from `open_sales` / `closed_sales` rows safely.
 */
export function parseSaleItems(rawItems) {
  if (Array.isArray(rawItems)) return rawItems;
  if (typeof rawItems === "string") {
    try {
      const parsed = JSON.parse(rawItems);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Aggregates total folds per shop-local `work_date` (`YYYY-MM-DD`) across
 * non-deleted `open_sales` and `closed_sales` rows per ADR-004 §4:
 * `SUM((Number(line.fold_count ?? serviceFoldMap.get(line.service_name) ?? 0)) * (Number(line.qty) || 1))`
 */
export function computeSaleFolds(saleRows = [], serviceFoldMap = new Map()) {
  const foldsByDate = new Map();

  for (const row of saleRows) {
    const workDate =
      typeof row?.work_date === "string"
        ? row.work_date.slice(0, 10)
        : row?.work_date instanceof Date
          ? row.work_date.toISOString().slice(0, 10)
          : "";
    if (!workDate) continue;

    const items = parseSaleItems(row.items);
    let rowFolds = 0;

    for (const line of items) {
      if (!line || line.type !== "service") continue;
      const snapshotFolds = Number(line.fold_count);
      const rawPerUnit =
        Number.isFinite(snapshotFolds) && snapshotFolds > 0
          ? snapshotFolds
          : (serviceFoldMap.get(line.service_name) ?? 0);
      const perUnit = Number(rawPerUnit);
      if (!Number.isFinite(perUnit) || perUnit <= 0) continue;
      const qty = Number(line.qty) || 1;
      if (!Number.isFinite(qty) || qty <= 0) continue;
      rowFolds += perUnit * qty;
    }

    if (rowFolds > 0) {
      foldsByDate.set(
        workDate,
        round2((foldsByDate.get(workDate) ?? 0) + rowFolds)
      );
    }
  }

  return foldsByDate;
}

/**
 * Computes a worker's daily `auto_fold_share` and `effective_fold_share`
 * given shop-wide `shopDayFolds` and shop-wide `onDutyCount` (ADR-004 §4).
 * When `overriddenFoldsSum` / `nonOverriddenOnDutyCount` are provided,
 * explicit overrides are subtracted from `shopDayFolds` and the remaining
 * balance is split evenly among non-overridden on-duty workers.
 */
export function computeDailyFoldSplit({
  shopDayFolds = 0,
  onDutyCount = 0,
  dayFraction = 0,
  foldShareOverride = null,
  overriddenFoldsSum = 0,
  nonOverriddenOnDutyCount = null,
}) {
  const folds = Number(shopDayFolds) || 0;
  const onDuty = Number(onDutyCount) || 0;
  const fraction = Number(dayFraction) || 0;
  const hasOverride =
    foldShareOverride !== null && foldShareOverride !== undefined;
  const remainingFolds = round2(
    Math.max(0, folds - (Number(overriddenFoldsSum) || 0))
  );
  const effectivePoolCount =
    nonOverriddenOnDutyCount !== null && nonOverriddenOnDutyCount !== undefined
      ? Number(nonOverriddenOnDutyCount)
      : onDuty;

  const auto_fold_share = hasOverride
    ? fraction > 0 && onDuty > 0
      ? round2(folds / onDuty)
      : 0
    : fraction > 0 && effectivePoolCount > 0
      ? round2(remainingFolds / effectivePoolCount)
      : 0;
  const effective_fold_share = hasOverride
    ? round2(Number(foldShareOverride))
    : auto_fold_share;

  return {
    shop_day_folds: round2(folds),
    on_duty_count: onDuty,
    auto_fold_share,
    effective_fold_share,
  };
}

/**
 * Validates `break_minutes` (whole integer between 0 and 1440).
 */
export function validateBreakMinutes(raw, { defaultZero = true } = {}) {
  if (raw === undefined || raw === null || raw === "") {
    return defaultZero ? 0 : undefined;
  }
  const n = parseStrictNumber(raw);
  if (n === null || !Number.isInteger(n) || n < 0 || n > MAX_BREAK_MINUTES) {
    throw badRequest(
      `break_minutes must be a whole number between 0 and ${MAX_BREAK_MINUTES}`
    );
  }
  return n;
}

/**
 * Validates optional attendance `notes` (trimmed string <= 500 chars or null).
 */
export function validateNotes(raw) {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw badRequest("notes must be a string or null");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_ATTENDANCE_NOTES_LENGTH) {
    throw badRequest(
      `notes must be at most ${MAX_ATTENDANCE_NOTES_LENGTH} characters`
    );
  }
  return trimmed || null;
}

/**
 * Normalizes optional soft-delete reason to <= 255 chars or null.
 */
export function normalizeDeleteReason(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw badRequest("reason must be a string");
  }
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, MAX_DELETE_REASON_LENGTH) : null;
}

const parseOptionalTimestamp = (raw, fieldName) => {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  const d = toUtcDate(raw);
  if (!d) {
    throw badRequest(`${fieldName} must be a valid timestamp`);
  }
  return d.toISOString();
};

const parseBoundedNumber = (raw, fieldName, min, max) => {
  const n = parseStrictNumber(raw);
  if (n === null || n < min || n > max) {
    throw badRequest(`${fieldName} must be between ${min} and ${max}`);
  }
  return round2(n);
};

/**
 * Validates `POST /api/attendance` manager payload.
 */
export function validateManagerAttendanceCreate(
  body,
  { shopTimezone = DEFAULT_SHOP_TIMEZONE } = {}
) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Attendance payload must be an object");
  }

  const userId = parsePositiveIntId(body.user_id);
  if (!userId) {
    throw badRequest("user_id must be a valid positive integer");
  }

  const timeIn =
    body.time_in !== undefined
      ? parseOptionalTimestamp(body.time_in, "time_in")
      : null;
  const timeOut =
    body.time_out !== undefined
      ? parseOptionalTimestamp(body.time_out, "time_out")
      : null;

  if (timeIn && timeOut && new Date(timeOut).getTime() < new Date(timeIn).getTime()) {
    throw badRequest("time_out must be on or after time_in");
  }

  let workDate;
  if (body.work_date !== undefined && body.work_date !== null && body.work_date !== "") {
    if (!isValidIsoDate(body.work_date)) {
      throw badRequest("work_date must be a valid YYYY-MM-DD date");
    }
    workDate = body.work_date;
  } else if (timeIn) {
    workDate = localDateInTimeZone(timeIn, shopTimezone);
  } else {
    throw badRequest("work_date must be a valid YYYY-MM-DD date");
  }

  const breakMinutes = validateBreakMinutes(body.break_minutes, {
    defaultZero: true,
  });

  const dayFraction =
    body.day_fraction !== undefined &&
    body.day_fraction !== null &&
    body.day_fraction !== ""
      ? parseBoundedNumber(body.day_fraction, "day_fraction", 0, MAX_DAY_FRACTION)
      : undefined;

  const otHours =
    body.ot_hours !== undefined && body.ot_hours !== null && body.ot_hours !== ""
      ? parseBoundedNumber(body.ot_hours, "ot_hours", 0, MAX_OT_HOURS)
      : undefined;

  let foldShareOverride =
    body.fold_share_override !== undefined &&
    body.fold_share_override !== null &&
    body.fold_share_override !== ""
      ? parseBoundedNumber(
          body.fold_share_override,
          "fold_share_override",
          0,
          MAX_FOLD_SHARE_OVERRIDE
        )
      : null;

  let commissionOverrides = {};
  if (body.commission_overrides !== undefined) {
    commissionOverrides = validateCommissionOverrides(body.commission_overrides);
    if (commissionOverrides.fold !== undefined) {
      foldShareOverride = commissionOverrides.fold;
    } else if (body.fold_share_override !== undefined && foldShareOverride !== null) {
      commissionOverrides.fold = foldShareOverride;
    }
  } else if (foldShareOverride !== null) {
    commissionOverrides = { fold: foldShareOverride };
  }

  let shopId;
  if (body.shop_id !== undefined && body.shop_id !== null && body.shop_id !== "") {
    shopId = parsePositiveIntId(body.shop_id);
    if (!shopId) {
      throw badRequest("shop_id must be a valid positive integer");
    }
  }

  const notes = validateNotes(body.notes) ?? null;

  return {
    user_id: userId,
    ...(shopId !== undefined ? { shop_id: shopId } : {}),
    work_date: workDate,
    time_in: timeIn,
    time_out: timeOut,
    break_minutes: breakMinutes,
    day_fraction: dayFraction,
    ot_hours: otHours,
    fold_share_override: foldShareOverride,
    commission_overrides: commissionOverrides,
    notes,
    auto_compute: Boolean(body.auto_compute),
  };
}

/**
 * Validates `PUT /api/attendance/:id` manager payload.
 * Never allows mutating `deleted_at` or changing ownership fields.
 */
export function validateManagerAttendanceUpdate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Attendance payload must be an object");
  }
  if (body.deleted_at !== undefined) {
    throw badRequest("Cannot modify deleted_at via update; use DELETE instead");
  }

  const patch = {};

  if (body.work_date !== undefined) {
    if (!isValidIsoDate(body.work_date)) {
      throw badRequest("work_date must be a valid YYYY-MM-DD date");
    }
    patch.work_date = body.work_date;
  }

  if (body.time_in !== undefined) {
    patch.time_in = parseOptionalTimestamp(body.time_in, "time_in");
  }
  if (body.time_out !== undefined) {
    patch.time_out = parseOptionalTimestamp(body.time_out, "time_out");
  }

  if (body.break_minutes !== undefined) {
    patch.break_minutes = validateBreakMinutes(body.break_minutes, {
      defaultZero: true,
    });
  }

  if (body.day_fraction !== undefined) {
    if (body.day_fraction === null || body.day_fraction === "") {
      patch.day_fraction = undefined;
    } else {
      patch.day_fraction = parseBoundedNumber(
        body.day_fraction,
        "day_fraction",
        0,
        MAX_DAY_FRACTION
      );
    }
  }

  if (body.ot_hours !== undefined) {
    if (body.ot_hours === null || body.ot_hours === "") {
      patch.ot_hours = undefined;
    } else {
      patch.ot_hours = parseBoundedNumber(
        body.ot_hours,
        "ot_hours",
        0,
        MAX_OT_HOURS
      );
    }
  }

  if (body.fold_share_override !== undefined) {
    patch.fold_share_override =
      body.fold_share_override === null || body.fold_share_override === ""
        ? null
        : parseBoundedNumber(
            body.fold_share_override,
            "fold_share_override",
            0,
            MAX_FOLD_SHARE_OVERRIDE
          );
  }

  if (body.commission_overrides !== undefined) {
    patch.commission_overrides = validateCommissionOverrides(
      body.commission_overrides
    );
    if (patch.commission_overrides.fold !== undefined) {
      patch.fold_share_override = patch.commission_overrides.fold;
    } else if (body.fold_share_override === undefined) {
      patch.fold_share_override = null;
    }
  }

  if (body.notes !== undefined) {
    patch.notes = validateNotes(body.notes);
  }

  const autoCompute = Boolean(body.auto_compute);
  const hasAnyKey =
    Object.keys(patch).length > 0 || body.auto_compute !== undefined;
  if (!hasAnyKey) {
    throw badRequest("No valid attendance fields provided to update");
  }

  return {
    patch,
    hasExplicitDayFraction: patch.day_fraction !== undefined,
    hasExplicitOtHours: patch.ot_hours !== undefined,
    auto_compute: autoCompute,
  };
}

/**
 * Formats an `attendance_logs` database row into a clean JSON response object.
 */
export function formatAttendanceRow(row) {
  const workDate =
    typeof row.work_date === "string"
      ? row.work_date.slice(0, 10)
      : row.work_date instanceof Date
        ? row.work_date.toISOString().slice(0, 10)
        : String(row.work_date);

  return {
    id: row.id !== undefined && row.id !== null ? Number(row.id) : null,
    shop_id:
      row.shop_id !== undefined && row.shop_id !== null
        ? Number(row.shop_id)
        : null,
    shop_name: row.shop_name ?? null,
    user_id: Number(row.user_id),
    username: row.username ?? null,
    full_name: row.full_name ?? null,
    work_date: workDate,
    time_in: toUtcIso(row.time_in),
    time_out: toUtcIso(row.time_out),
    break_minutes:
      row.break_minutes === null || row.break_minutes === undefined
        ? 0
        : Number(row.break_minutes),
    day_fraction:
      row.day_fraction === null || row.day_fraction === undefined
        ? 1
        : Number(row.day_fraction),
    ot_hours:
      row.ot_hours === null || row.ot_hours === undefined
        ? 0
        : Number(row.ot_hours),
    fold_share_override:
      row.fold_share_override === null || row.fold_share_override === undefined
        ? null
        : Number(row.fold_share_override),
    commission_overrides: parseJsonObject(row.commission_overrides),
    source: row.source ?? "worker",
    notes: row.notes ?? null,
    edited_by:
      row.edited_by !== undefined && row.edited_by !== null
        ? Number(row.edited_by)
        : null,
    created_at: toUtcIso(row.created_at),
    updated_at: toUtcIso(row.updated_at),
  };
}
