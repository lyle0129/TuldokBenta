import {
  DEFAULT_SHOP_TIMEZONE,
  computeDailyFoldSplit,
  computeSaleFolds,
  parseDateRange,
  round2,
  toUtcIso,
} from "./attendance.js";
import {
  DEFAULT_PAY_PROFILE,
  isValidIsoDate,
  parsePositiveIntId,
} from "./workforce.js";

export {
  DEFAULT_SHOP_TIMEZONE,
  DEFAULT_PAY_PROFILE,
  computeDailyFoldSplit,
  computeSaleFolds,
  isValidIsoDate,
  parseDateRange,
  parsePositiveIntId,
  round2,
};

export const VALID_ADJUSTMENT_TYPES = Object.freeze([
  "cash_advance",
  "shortage",
  "bonus",
  "other_deduction",
]);

export const DEDUCTION_ADJUSTMENT_TYPES = new Set([
  "cash_advance",
  "shortage",
  "other_deduction",
]);

export const VALID_PAYSLIP_STATUSES = Object.freeze([
  "draft",
  "finalized",
  "paid",
]);

export const VALID_PAYSLIP_TRANSITIONS = Object.freeze({
  draft: new Set(["finalized", "paid"]),
  finalized: new Set(["paid"]),
  paid: new Set(),
});

export const MAX_ADJUSTMENT_AMOUNT = 99999999.99;
export const MAX_PAYROLL_NOTES_LENGTH = 500;

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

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

const normalizeOptionalNotes = (raw) => {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw badRequest("notes must be a string or null");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_PAYROLL_NOTES_LENGTH) {
    throw badRequest(
      `notes must be at most ${MAX_PAYROLL_NOTES_LENGTH} characters`
    );
  }
  return trimmed || null;
};

const formatDateOnly = (value) => {
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
};

const readDateBucket = (source, workDate) => {
  if (!source) return 0;
  const raw = source instanceof Map ? source.get(workDate) : source[workDate];
  const n = Number(raw ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const toSafeRate = (raw, fallback) => {
  if (raw === undefined || raw === null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? round2(n) : fallback;
};

/**
 * Pure payslip computation engine (ADR-004 §4.3).
 * Side-effect free; computes per-day breakdown and period totals from a
 * worker's pay profile, active attendance logs, shop-wide daily folds,
 * shop-wide on-duty counts, and selected adjustments.
 */
export function computePayslipPreview({
  profile,
  attendanceLogs = [],
  shopDailyFolds,
  onDutyCountByDate,
  adjustments = [],
} = {}) {
  const dailyRate = toSafeRate(
    profile?.daily_rate,
    DEFAULT_PAY_PROFILE.daily_rate
  );
  const otHourlyRate = toSafeRate(
    profile?.ot_hourly_rate,
    DEFAULT_PAY_PROFILE.ot_hourly_rate
  );
  const foldRate = toSafeRate(
    profile?.fold_rate,
    DEFAULT_PAY_PROFILE.fold_rate
  );

  const activeLogs = (Array.isArray(attendanceLogs) ? attendanceLogs : [])
    .filter((log) => log && (log.deleted_at === null || log.deleted_at === undefined))
    .map((log) => ({
      log,
      workDate: formatDateOnly(log.work_date),
    }))
    .filter((entry) => entry.workDate.length === 10)
    .sort((a, b) => {
      if (a.workDate !== b.workDate) {
        return a.workDate < b.workDate ? -1 : 1;
      }
      return Number(a.log.id ?? 0) - Number(b.log.id ?? 0);
    });

  const daily_breakdown = [];
  let totalDaysSum = 0;
  let basicPaySum = 0;
  let totalOtHoursSum = 0;
  let otPaySum = 0;
  let totalFoldsSum = 0;
  let foldCommissionSum = 0;

  for (const { log, workDate } of activeLogs) {
    const rawDayFraction = Number(log.day_fraction ?? 0);
    const dayFraction = Number.isFinite(rawDayFraction)
      ? round2(rawDayFraction)
      : 0;

    const rawOtHours = Number(log.ot_hours ?? 0);
    const otHours = Number.isFinite(rawOtHours) ? round2(rawOtHours) : 0;

    const hasOverride =
      log.fold_share_override !== null && log.fold_share_override !== undefined;
    const rawOverride = hasOverride ? Number(log.fold_share_override) : null;
    const foldShareOverride =
      rawOverride !== null && Number.isFinite(rawOverride)
        ? round2(rawOverride)
        : null;

    const shopDayFolds = readDateBucket(shopDailyFolds, workDate);
    const onDutyCount = readDateBucket(onDutyCountByDate, workDate);

    const dayBasicPay = round2(dayFraction * dailyRate);
    const dayOtPay = round2(otHours * otHourlyRate);
    const foldSplit = computeDailyFoldSplit({
      shopDayFolds,
      onDutyCount,
      foldShareOverride,
      dayFraction,
    });
    const dayFoldCommission = round2(
      foldSplit.effective_fold_share * foldRate
    );
    const dayTotal = round2(dayBasicPay + dayOtPay + dayFoldCommission);

    totalDaysSum += dayFraction;
    basicPaySum += dayBasicPay;
    totalOtHoursSum += otHours;
    otPaySum += dayOtPay;
    totalFoldsSum += foldSplit.effective_fold_share;
    foldCommissionSum += dayFoldCommission;

    daily_breakdown.push({
      attendance_id:
        log.id !== undefined && log.id !== null ? Number(log.id) : null,
      work_date: workDate,
      day_fraction: dayFraction,
      ot_hours: otHours,
      shop_day_folds: foldSplit.shop_day_folds,
      on_duty_count: foldSplit.on_duty_count,
      auto_fold_share: foldSplit.auto_fold_share,
      fold_share_override: foldShareOverride,
      effective_fold_share: foldSplit.effective_fold_share,
      basic_pay: dayBasicPay,
      ot_pay: dayOtPay,
      fold_commission: dayFoldCommission,
      day_total: dayTotal,
    });
  }

  const total_days = round2(totalDaysSum);
  const basic_pay = round2(basicPaySum);
  const total_ot_hours = round2(totalOtHoursSum);
  const ot_pay = round2(otPaySum);
  const total_folds = round2(totalFoldsSum);
  const fold_commission = round2(foldCommissionSum);
  const gross_pay = round2(basic_pay + ot_pay + fold_commission);

  let additionsSum = 0;
  let deductionsSum = 0;

  for (const adj of Array.isArray(adjustments) ? adjustments : []) {
    if (!adj || (adj.deleted_at !== null && adj.deleted_at !== undefined)) {
      continue;
    }
    const amt = Number(adj.amount);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    if (adj.type === "bonus") {
      additionsSum += amt;
    } else if (DEDUCTION_ADJUSTMENT_TYPES.has(adj.type)) {
      deductionsSum += amt;
    }
  }

  const total_additions = round2(additionsSum);
  const total_deductions = round2(deductionsSum);
  const net_pay = round2(gross_pay + total_additions - total_deductions);

  return {
    daily_rate_snapshot: dailyRate,
    ot_hourly_rate_snapshot: otHourlyRate,
    fold_rate_snapshot: foldRate,
    total_days,
    basic_pay,
    total_ot_hours,
    ot_pay,
    total_folds,
    fold_commission,
    gross_pay,
    total_additions,
    total_deductions,
    net_pay,
    daily_breakdown,
  };
}

/**
 * Validates `POST /api/payroll/adjustments` payload.
 */
export function validateAdjustmentCreate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Adjustment payload must be an object");
  }

  const userId = parsePositiveIntId(body.user_id);
  if (!userId) {
    throw badRequest("user_id must be a valid positive integer");
  }

  if (!isValidIsoDate(body.adjustment_date)) {
    throw badRequest("adjustment_date must be a valid YYYY-MM-DD date");
  }

  if (
    typeof body.type !== "string" ||
    !VALID_ADJUSTMENT_TYPES.includes(body.type)
  ) {
    throw badRequest(
      `type must be one of: ${VALID_ADJUSTMENT_TYPES.join(", ")}`
    );
  }

  const rawAmount = parseStrictNumber(body.amount);
  if (rawAmount === null || rawAmount <= 0 || rawAmount > MAX_ADJUSTMENT_AMOUNT) {
    throw badRequest("amount must be greater than 0");
  }
  const amount = round2(rawAmount);
  if (amount <= 0) {
    throw badRequest("amount must be greater than 0");
  }

  const notes = normalizeOptionalNotes(body.notes);

  let postToExpenses = false;
  if (body.post_to_expenses !== undefined) {
    if (typeof body.post_to_expenses !== "boolean") {
      throw badRequest("post_to_expenses must be a boolean");
    }
    postToExpenses = body.post_to_expenses;
  }

  if (postToExpenses && body.type !== "cash_advance") {
    throw badRequest(
      "post_to_expenses is only supported for cash_advance adjustments"
    );
  }

  return {
    user_id: userId,
    adjustment_date: body.adjustment_date,
    type: body.type,
    amount,
    notes,
    post_to_expenses: postToExpenses,
  };
}

/**
 * Validates `POST /api/payroll/payslips/preview` and `POST /api/payroll/payslips`.
 */
export function validatePayslipPeriodPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Payslip payload must be an object");
  }

  const userId = parsePositiveIntId(body.user_id);
  if (!userId) {
    throw badRequest("user_id must be a valid positive integer");
  }

  if (!isValidIsoDate(body.period_start)) {
    throw badRequest("period_start must be a valid YYYY-MM-DD date");
  }
  if (!isValidIsoDate(body.period_end)) {
    throw badRequest("period_end must be a valid YYYY-MM-DD date");
  }
  if (body.period_end < body.period_start) {
    throw badRequest("period_end must be on or after period_start");
  }

  const hasAdjustmentIds =
    body.adjustment_ids !== undefined && body.adjustment_ids !== null;
  let adjustmentIds = [];

  if (hasAdjustmentIds) {
    if (!Array.isArray(body.adjustment_ids)) {
      throw badRequest("adjustment_ids must be an array of positive integers");
    }
    const seen = new Set();
    for (const rawId of body.adjustment_ids) {
      const id = parsePositiveIntId(rawId);
      if (!id) {
        throw badRequest("adjustment_ids must contain only positive integers");
      }
      if (seen.has(id)) {
        throw badRequest("adjustment_ids must not contain duplicate IDs");
      }
      seen.add(id);
      adjustmentIds.push(id);
    }
  }

  let allowOverlap = false;
  if (body.allow_overlap !== undefined) {
    if (typeof body.allow_overlap !== "boolean") {
      throw badRequest("allow_overlap must be a boolean");
    }
    allowOverlap = body.allow_overlap;
  }

  const notes = normalizeOptionalNotes(body.notes);

  return {
    user_id: userId,
    period_start: body.period_start,
    period_end: body.period_end,
    adjustment_ids: adjustmentIds,
    has_adjustment_ids: hasAdjustmentIds,
    allow_overlap: allowOverlap,
    notes,
  };
}

/**
 * Validates `PATCH /api/payroll/payslips/:id/status` payload.
 */
export function validatePayslipStatusUpdate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Payslip status payload must be an object");
  }

  if (
    typeof body.status !== "string" ||
    (body.status !== "finalized" && body.status !== "paid")
  ) {
    throw badRequest("status must be 'finalized' or 'paid'");
  }

  let postToExpenses = false;
  if (body.post_to_expenses !== undefined) {
    if (typeof body.post_to_expenses !== "boolean") {
      throw badRequest("post_to_expenses must be a boolean");
    }
    postToExpenses = body.post_to_expenses;
  }

  let paidDate = null;
  if (
    body.paid_date !== undefined &&
    body.paid_date !== null &&
    body.paid_date !== ""
  ) {
    if (!isValidIsoDate(body.paid_date)) {
      throw badRequest("paid_date must be a valid YYYY-MM-DD date");
    }
    paidDate = body.paid_date;
  }

  return {
    status: body.status,
    post_to_expenses: postToExpenses,
    paid_date: paidDate,
  };
}

/**
 * Checks whether a payslip status transition is allowed (`draft -> finalized`,
 * `draft -> paid`, `finalized -> paid`).
 */
export function canTransitionPayslipStatus(currentStatus, nextStatus) {
  const allowed = VALID_PAYSLIP_TRANSITIONS[currentStatus];
  return Boolean(allowed && allowed.has(nextStatus));
}

/**
 * Formats a `payroll_adjustments` DB row safely with numeric conversions.
 */
export function formatAdjustmentRow(row) {
  return {
    id: row.id !== undefined && row.id !== null ? Number(row.id) : null,
    shop_id:
      row.shop_id !== undefined && row.shop_id !== null
        ? Number(row.shop_id)
        : null,
    user_id: Number(row.user_id),
    username: row.username ?? null,
    full_name: row.full_name ?? null,
    adjustment_date: formatDateOnly(row.adjustment_date),
    type: row.type,
    amount: round2(Number(row.amount ?? 0)),
    notes: row.notes ?? null,
    payslip_id:
      row.payslip_id !== undefined && row.payslip_id !== null
        ? Number(row.payslip_id)
        : null,
    payslip_status: row.payslip_status ?? null,
    linked_expense_id:
      row.linked_expense_id !== undefined && row.linked_expense_id !== null
        ? Number(row.linked_expense_id)
        : null,
    created_by:
      row.created_by !== undefined && row.created_by !== null
        ? Number(row.created_by)
        : null,
    created_at: toUtcIso(row.created_at),
  };
}

const parseDailyBreakdown = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

/**
 * Formats a `payslips` DB row safely with numeric conversions.
 */
export function formatPayslipRow(row) {
  const formatted = {
    id: row.id !== undefined && row.id !== null ? Number(row.id) : null,
    shop_id:
      row.shop_id !== undefined && row.shop_id !== null
        ? Number(row.shop_id)
        : null,
    shop_name: row.shop_name ?? null,
    user_id: Number(row.user_id),
    username: row.username ?? null,
    full_name: row.full_name ?? null,
    period_start: formatDateOnly(row.period_start),
    period_end: formatDateOnly(row.period_end),
    status: row.status ?? "draft",
    daily_rate_snapshot: round2(Number(row.daily_rate_snapshot ?? 0)),
    ot_hourly_rate_snapshot: round2(Number(row.ot_hourly_rate_snapshot ?? 0)),
    fold_rate_snapshot: round2(Number(row.fold_rate_snapshot ?? 0)),
    total_days: round2(Number(row.total_days ?? 0)),
    basic_pay: round2(Number(row.basic_pay ?? 0)),
    total_ot_hours: round2(Number(row.total_ot_hours ?? 0)),
    ot_pay: round2(Number(row.ot_pay ?? 0)),
    total_folds: round2(Number(row.total_folds ?? 0)),
    fold_commission: round2(Number(row.fold_commission ?? 0)),
    gross_pay: round2(Number(row.gross_pay ?? 0)),
    total_additions: round2(Number(row.total_additions ?? 0)),
    total_deductions: round2(Number(row.total_deductions ?? 0)),
    net_pay: round2(Number(row.net_pay ?? 0)),
    daily_breakdown: parseDailyBreakdown(row.daily_breakdown),
    linked_expense_id:
      row.linked_expense_id !== undefined && row.linked_expense_id !== null
        ? Number(row.linked_expense_id)
        : null,
    paid_at: toUtcIso(row.paid_at),
    notes: row.notes ?? null,
    created_by:
      row.created_by !== undefined && row.created_by !== null
        ? Number(row.created_by)
        : null,
    created_at: toUtcIso(row.created_at),
    updated_at: toUtcIso(row.updated_at),
  };

  if (Array.isArray(row.adjustments)) {
    formatted.adjustments = row.adjustments.map(formatAdjustmentRow);
  }

  return formatted;
}
