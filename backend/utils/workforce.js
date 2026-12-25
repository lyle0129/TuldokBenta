/**
 * Pure validators, normalizers, and scoping helpers for workforce & pay profiles (ADR-004).
 */

export const MAX_FOLD_COUNT = 1000;
export const MAX_MONEY_RATE = 99999999.99;
export const MAX_SHIFT_LABEL_LENGTH = 50;
export const MAX_SCHEDULE_NOTES_LENGTH = 500;
export const MAX_SCHEDULE_BULK_ENTRIES = 2000;

export const DEFAULT_PAY_PROFILE = Object.freeze({
  daily_rate: 0,
  ot_hourly_rate: 0,
  fold_rate: 0,
  standard_shift_hours: 8,
  half_day_threshold_hours: 4,
});

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

const daysInYearMonth = (year, monthNum) =>
  new Date(Date.UTC(year, monthNum, 0)).getUTCDate();

const round2 = (n) => Math.round(n * 100) / 100;

const parseStrictNumber = (raw) => {
  if (raw === null || raw === undefined || typeof raw === "boolean" || typeof raw === "object") {
    return null;
  }
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/**
 * Validates `services.fold_count` (integer 0..1000).
 * Callers handle `undefined` separately (default 0 on create, omitted on update).
 */
export function validateFoldCount(raw) {
  const n = parseStrictNumber(raw);
  if (n === null || !Number.isInteger(n) || n < 0 || n > MAX_FOLD_COUNT) {
    return {
      ok: false,
      message: `fold_count must be a whole number between 0 and ${MAX_FOLD_COUNT}`,
    };
  }
  return { ok: true, value: n };
}

/**
 * Validates and normalizes `worker_pay_profiles` fields per ADR-004.
 */
export function validatePayProfile(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "Pay profile payload must be an object" };
  }

  const parsed = {};
  const fields = [
    ["daily_rate", "Daily rate"],
    ["ot_hourly_rate", "OT hourly rate"],
    ["fold_rate", "Fold rate"],
    ["standard_shift_hours", "Standard shift hours"],
    ["half_day_threshold_hours", "Half-day threshold hours"],
  ];

  for (const [key, label] of fields) {
    if (body[key] === undefined) {
      parsed[key] = DEFAULT_PAY_PROFILE[key];
      continue;
    }
    const n = parseStrictNumber(body[key]);
    if (n === null) {
      return { ok: false, message: `${label} must be a valid number` };
    }
    parsed[key] = round2(n);
  }

  if (parsed.daily_rate < 0 || parsed.daily_rate > MAX_MONEY_RATE) {
    return { ok: false, message: "Daily rate must be 0 or greater" };
  }
  if (parsed.ot_hourly_rate < 0 || parsed.ot_hourly_rate > MAX_MONEY_RATE) {
    return { ok: false, message: "OT hourly rate must be 0 or greater" };
  }
  if (parsed.fold_rate < 0 || parsed.fold_rate > MAX_MONEY_RATE) {
    return { ok: false, message: "Fold rate must be 0 or greater" };
  }
  if (parsed.standard_shift_hours <= 0 || parsed.standard_shift_hours > 24) {
    return {
      ok: false,
      message: "Standard shift hours must be greater than 0 and at most 24",
    };
  }
  if (
    parsed.half_day_threshold_hours < 0 ||
    parsed.half_day_threshold_hours > parsed.standard_shift_hours
  ) {
    return {
      ok: false,
      message:
        "Half-day threshold hours must be between 0 and standard shift hours",
    };
  }

  return { ok: true, value: parsed };
}

/**
 * Parses a positive integer route parameter (e.g. `:userId`).
 */
export function parsePositiveIntId(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean") return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Validates, deduplicates, and sorts a Time Clock allowlist of worker IDs.
 */
export function parseKioskWorkerIds(raw, kioskUserId) {
  if (!Array.isArray(raw)) {
    return { ok: false, message: "worker_ids must be an array" };
  }

  const selfId = Number(kioskUserId);
  const seen = new Set();

  for (const item of raw) {
    const id = parsePositiveIntId(item);
    if (!id) {
      return { ok: false, message: "Every worker_id must be a positive integer" };
    }
    if (id === selfId) {
      return {
        ok: false,
        message: "An account cannot include itself in its Time Clock worker list",
      };
    }
    seen.add(id);
  }

  return { ok: true, value: Array.from(seen).sort((a, b) => a - b) };
}

/**
 * ADR-004 Section 1 worker scoping rule (independent of `user_shops`):
 * - Target must have `role === 'worker'`.
 * - `super_admin` may manage any active worker on the selected shop.
 * - `manager` may manage workers with `manager_id IS NULL` or `manager_id === req.user.id`.
 */
export function canActorManageWorker(actor, worker) {
  if (!actor || !worker) return false;
  if (worker.role !== "worker") return false;
  if (actor.role === "super_admin") return true;
  if (actor.role === "manager") {
    if (worker.manager_id === null || worker.manager_id === undefined) {
      return true;
    }
    return Number(worker.manager_id) === Number(actor.id);
  }
  return false;
}

/**
 * Maps a joined `users` + `worker_pay_profiles` row into a safe public response.
 * Never leaks sensitive columns such as `password_hash` or `token_version`.
 */
export function formatPayProfileRow(row) {
  const hasProfile = row.profile_id !== null && row.profile_id !== undefined;
  return {
    user_id: Number(row.user_id ?? row.id),
    username: row.username,
    full_name: row.full_name,
    role: row.role,
    is_active: Boolean(row.is_active),
    manager_id:
      row.manager_id === null || row.manager_id === undefined
        ? null
        : Number(row.manager_id),
    has_profile: hasProfile,
    daily_rate:
      row.daily_rate === null || row.daily_rate === undefined
        ? DEFAULT_PAY_PROFILE.daily_rate
        : Number(row.daily_rate),
    ot_hourly_rate:
      row.ot_hourly_rate === null || row.ot_hourly_rate === undefined
        ? DEFAULT_PAY_PROFILE.ot_hourly_rate
        : Number(row.ot_hourly_rate),
    fold_rate:
      row.fold_rate === null || row.fold_rate === undefined
        ? DEFAULT_PAY_PROFILE.fold_rate
        : Number(row.fold_rate),
    standard_shift_hours:
      row.standard_shift_hours === null || row.standard_shift_hours === undefined
        ? DEFAULT_PAY_PROFILE.standard_shift_hours
        : Number(row.standard_shift_hours),
    half_day_threshold_hours:
      row.half_day_threshold_hours === null ||
      row.half_day_threshold_hours === undefined
        ? DEFAULT_PAY_PROFILE.half_day_threshold_hours
        : Number(row.half_day_threshold_hours),
    updated_by:
      row.updated_by === null || row.updated_by === undefined
        ? null
        : Number(row.updated_by),
    updated_at: row.updated_at ?? null,
    ...(row.commission_rates !== undefined
      ? {
          commission_rates: Array.isArray(row.commission_rates)
            ? row.commission_rates
            : typeof row.commission_rates === "string"
              ? (() => {
                  try {
                    const parsed = JSON.parse(row.commission_rates);
                    return Array.isArray(parsed) ? parsed : [];
                  } catch {
                    return [];
                  }
                })()
              : [],
        }
      : {}),
  };
}

/**
 * Strictly validates a `YYYY-MM` month parameter and returns its calendar bounds.
 * Throws a 400 Error on invalid input.
 */
export function parseMonthParam(month) {
  if (typeof month !== "string") {
    throw badRequest("month must be a valid YYYY-MM value");
  }
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) {
    throw badRequest("month must be in YYYY-MM format");
  }
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  if (year < 1900 || year > 2100 || monthNum < 1 || monthNum > 12) {
    throw badRequest("month must be a valid calendar month (YYYY-MM)");
  }

  const daysInMonth = daysInYearMonth(year, monthNum);
  return {
    month,
    startDate: `${month}-01`,
    endDate: `${month}-${String(daysInMonth).padStart(2, "0")}`,
    daysInMonth,
  };
}

/**
 * Checks whether a value is a strict valid calendar `YYYY-MM-DD` date string.
 */
export function isValidIsoDate(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || monthNum < 1 || monthNum > 12) {
    return false;
  }
  return day >= 1 && day <= daysInYearMonth(year, monthNum);
}

const normalizeScheduleTime = (raw, fieldName) => {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw badRequest(`${fieldName} must be in HH:MM or HH:MM:SS format`);
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.test(trimmed)) {
    throw badRequest(`${fieldName} must be in HH:MM or HH:MM:SS format`);
  }
  return trimmed;
};

/**
 * Validates and deduplicates bulk `duty_schedules` entries for ADR-004.
 * Duplicate `(user_id, duty_date)` pairs resolve with last-write-wins semantics
 * after validating every entry in the payload.
 */
export function parseScheduleEntries(entries, monthInfo = null) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw badRequest("entries must be a non-empty array");
  }
  if (entries.length > MAX_SCHEDULE_BULK_ENTRIES) {
    throw badRequest(
      `Cannot update more than ${MAX_SCHEDULE_BULK_ENTRIES} schedule entries at once`
    );
  }

  const hasMonthBounds = Boolean(monthInfo?.startDate && monthInfo?.endDate);
  const byCell = new Map();

  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw badRequest("Each schedule entry must be an object");
    }

    const userId = parsePositiveIntId(entry.user_id);
    if (!userId) {
      throw badRequest("Each schedule entry must have a valid user_id");
    }

    if (!isValidIsoDate(entry.duty_date)) {
      throw badRequest("Each schedule entry must have a valid YYYY-MM-DD duty_date");
    }

    if (
      hasMonthBounds &&
      (entry.duty_date < monthInfo.startDate || entry.duty_date > monthInfo.endDate)
    ) {
      throw badRequest(
        `duty_date ${entry.duty_date} must fall within ${monthInfo.month ?? `${monthInfo.startDate} to ${monthInfo.endDate}`}`
      );
    }

    let shopId = null;
    if (entry.shop_id !== undefined && entry.shop_id !== null && entry.shop_id !== "") {
      shopId = parsePositiveIntId(entry.shop_id);
      if (!shopId) {
        throw badRequest("Each schedule entry must have a valid shop_id");
      }
    }

    const action = entry.action === undefined ? "upsert" : entry.action;
    if (action !== "upsert" && action !== "delete") {
      throw badRequest("Schedule entry action must be 'upsert' or 'delete'");
    }

    const cellKey = `${shopId ?? ""}:${userId}:${entry.duty_date}`;

    if (action === "delete") {
      byCell.set(cellKey, {
        ...(shopId !== null ? { shop_id: shopId } : {}),
        user_id: userId,
        duty_date: entry.duty_date,
        action: "delete",
      });
      continue;
    }

    if (typeof entry.shift_label !== "string") {
      throw badRequest("shift_label must be a non-empty string");
    }
    const shiftLabel = entry.shift_label.trim();
    if (!shiftLabel || shiftLabel.length > MAX_SHIFT_LABEL_LENGTH) {
      throw badRequest(
        `shift_label must be between 1 and ${MAX_SHIFT_LABEL_LENGTH} characters`
      );
    }

    const startTime = normalizeScheduleTime(entry.start_time, "start_time");
    const endTime = normalizeScheduleTime(entry.end_time, "end_time");

    let notes = null;
    if (entry.notes !== undefined && entry.notes !== null) {
      if (typeof entry.notes !== "string") {
        throw badRequest("notes must be a string or null");
      }
      const trimmedNotes = entry.notes.trim();
      if (trimmedNotes.length > MAX_SCHEDULE_NOTES_LENGTH) {
        throw badRequest(
          `notes must be at most ${MAX_SCHEDULE_NOTES_LENGTH} characters`
        );
      }
      notes = trimmedNotes || null;
    }

    byCell.set(cellKey, {
      ...(shopId !== null ? { shop_id: shopId } : {}),
      user_id: userId,
      duty_date: entry.duty_date,
      action: "upsert",
      shift_label: shiftLabel,
      start_time: startTime,
      end_time: endTime,
      notes,
    });
  }

  const deduped = [...byCell.values()];
  return {
    entries: deduped,
    upserts: deduped.filter((item) => item.action === "upsert"),
    deletes: deduped.filter((item) => item.action === "delete"),
  };
}

/**
 * Formats a `duty_schedules` database row into a clean JSON response object.
 */
export function formatScheduleRow(row) {
  const dutyDate =
    typeof row.duty_date === "string"
      ? row.duty_date.slice(0, 10)
      : row.duty_date instanceof Date
        ? row.duty_date.toISOString().slice(0, 10)
        : String(row.duty_date);

  return {
    id: row.id !== undefined && row.id !== null ? Number(row.id) : null,
    shop_id: row.shop_id !== undefined && row.shop_id !== null ? Number(row.shop_id) : null,
    shop_name: row.shop_name ?? null,
    user_id: Number(row.user_id),
    duty_date: dutyDate,
    shift_label: row.shift_label,
    start_time: row.start_time ? String(row.start_time).slice(0, 8) : null,
    end_time: row.end_time ? String(row.end_time).slice(0, 8) : null,
    notes: row.notes ?? null,
    created_by:
      row.created_by !== undefined && row.created_by !== null
        ? Number(row.created_by)
        : null,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  };
}
