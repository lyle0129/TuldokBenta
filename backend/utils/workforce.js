/**
 * Pure validators, normalizers, and scoping helpers for workforce & pay profiles (ADR-004).
 */

export const MAX_FOLD_COUNT = 1000;
export const MAX_MONEY_RATE = 99999999.99;

export const DEFAULT_PAY_PROFILE = Object.freeze({
  daily_rate: 0,
  ot_hourly_rate: 0,
  fold_rate: 0,
  standard_shift_hours: 8,
  half_day_threshold_hours: 4,
});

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
 * ADR-004 Section 1 worker scoping rule (shop assignment is verified separately):
 * - Target must have `role === 'worker'`.
 * - `super_admin` may manage any worker in the shop.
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
  };
}
