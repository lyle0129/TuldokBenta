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
import {
  computeDailyCommissionSplits,
  parseJsonArray,
  parseJsonObject,
  resolveEffectiveWorkerRates,
  synthesizeFallbackFoldType,
} from "./commissions.js";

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
  overriddenFoldsByDate,
  nonOverriddenFoldsOnDutyByDate,
  adjustments = [],
  commissionTypes,
  shopDailyCommissions,
  eligibleOnDutyByDateByCode,
  eligibleDayFractionByDateByCode,
  overriddenUnitsByDateByCode,
  nonOverriddenOnDutyByDateByCode,
  nonOverriddenDayFractionByDateByCode,
  workerCommissionRates = [],
} = {}) {
  const dailyRate = toSafeRate(
    profile?.daily_rate,
    DEFAULT_PAY_PROFILE.daily_rate
  );
  const otHourlyRate = toSafeRate(
    profile?.ot_hourly_rate,
    DEFAULT_PAY_PROFILE.ot_hourly_rate
  );
  const legacyFoldRate = toSafeRate(
    profile?.fold_rate,
    DEFAULT_PAY_PROFILE.fold_rate
  );

  const useMultiCommission = Array.isArray(commissionTypes);
  const effectiveActiveTypes = useMultiCommission
    ? commissionTypes.filter((t) => t && t.is_active !== false)
    : [synthesizeFallbackFoldType(legacyFoldRate)];

  const resolvedWorkerRates = useMultiCommission
    ? resolveEffectiveWorkerRates(
        effectiveActiveTypes,
        workerCommissionRates,
        legacyFoldRate
      )
    : resolveEffectiveWorkerRates(
        effectiveActiveTypes,
        [{ code: "fold", rate: legacyFoldRate, is_enabled: true }],
        legacyFoldRate
      );

  const workerRatesByCode = new Map(
    resolvedWorkerRates.map((r) => [r.code, r])
  );
  const foldRateEntry = workerRatesByCode.get("fold");
  const foldRate = foldRateEntry ? foldRateEntry.rate : 0;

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

  const summaryAccumByCode = new Map(
    resolvedWorkerRates.map((r) => [
      r.code,
      {
        commission_type_id: r.commission_type_id,
        code: r.code,
        name: r.name,
        unit_label: r.unit_label,
        split_mode: r.split_mode,
        calc_mode: r.calc_mode ?? "per_unit_rate",
        rate: r.rate,
        is_enabled: r.is_enabled,
        total_units: 0,
        total_amount: 0,
      },
    ])
  );

  const daily_breakdown = [];
  let totalDaysSum = 0;
  let basicPaySum = 0;
  let totalOtHoursSum = 0;
  let otPaySum = 0;
  let totalFoldsSum = 0;
  let foldCommissionSum = 0;
  let totalCommissionSum = 0;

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

    const dayBasicPay = round2(dayFraction * dailyRate);
    const dayOtPay = round2(otHours * otHourlyRate);

    let dayCommissions = [];
    let dayCommissionTotal = 0;
    let foldSplit;
    let dayFoldCommission;

    if (useMultiCommission) {
      const shopDayUnitsByCode =
        shopDailyCommissions instanceof Map
          ? shopDailyCommissions.get(workDate)
          : shopDailyCommissions?.[workDate];
      const eligibleOnDutyByCode =
        eligibleOnDutyByDateByCode instanceof Map
          ? eligibleOnDutyByDateByCode.get(workDate)
          : eligibleOnDutyByDateByCode?.[workDate];
      const eligibleDayFractionSumByCode =
        eligibleDayFractionByDateByCode instanceof Map
          ? eligibleDayFractionByDateByCode.get(workDate)
          : eligibleDayFractionByDateByCode?.[workDate];
      const overriddenUnitsByCode =
        overriddenUnitsByDateByCode instanceof Map
          ? overriddenUnitsByDateByCode.get(workDate)
          : overriddenUnitsByDateByCode?.[workDate];
      const nonOverriddenOnDutyByCode =
        nonOverriddenOnDutyByDateByCode instanceof Map
          ? nonOverriddenOnDutyByDateByCode.get(workDate)
          : nonOverriddenOnDutyByDateByCode?.[workDate];
      const nonOverriddenDayFractionSumByCode =
        nonOverriddenDayFractionByDateByCode instanceof Map
          ? nonOverriddenDayFractionByDateByCode.get(workDate)
          : nonOverriddenDayFractionByDateByCode?.[workDate];

      const computedSplit = computeDailyCommissionSplits({
        activeTypes: effectiveActiveTypes,
        shopDayUnitsByCode,
        eligibleOnDutyByCode,
        eligibleDayFractionSumByCode,
        overriddenUnitsByCode,
        nonOverriddenOnDutyByCode,
        nonOverriddenDayFractionSumByCode,
        dayFraction,
        workerRatesByCode,
        overrides: parseJsonObject(log.commission_overrides),
        legacyFoldOverride: foldShareOverride,
      });

      dayCommissions = computedSplit.commissions;
      dayCommissionTotal = computedSplit.total_commission;
      foldSplit = {
        shop_day_folds: computedSplit.fold.shop_day_folds,
        on_duty_count: computedSplit.fold.on_duty_count,
        auto_fold_share: computedSplit.fold.auto_fold_share,
        effective_fold_share: computedSplit.fold.effective_fold_share,
      };
      dayFoldCommission = computedSplit.fold.fold_commission;

      for (const entry of dayCommissions) {
        const acc = summaryAccumByCode.get(entry.code);
        if (acc) {
          acc.total_units = round2(acc.total_units + entry.effective_units);
          acc.total_amount = round2(acc.total_amount + entry.amount);
        }
      }
    } else {
      const shopDayFolds = readDateBucket(shopDailyFolds, workDate);
      const onDutyCount = readDateBucket(onDutyCountByDate, workDate);
      const overriddenFoldsSum = readDateBucket(overriddenFoldsByDate, workDate);
      const nonOverriddenOnDutyCount =
        nonOverriddenFoldsOnDutyByDate !== undefined &&
        nonOverriddenFoldsOnDutyByDate !== null
          ? readDateBucket(nonOverriddenFoldsOnDutyByDate, workDate)
          : null;

      foldSplit = computeDailyFoldSplit({
        shopDayFolds,
        onDutyCount,
        foldShareOverride,
        dayFraction,
        overriddenFoldsSum,
        nonOverriddenOnDutyCount,
      });
      dayFoldCommission = round2(foldSplit.effective_fold_share * foldRate);
      dayCommissionTotal = dayFoldCommission;

      dayCommissions = [
        {
          commission_type_id: null,
          code: "fold",
          name: "Fold",
          unit_label: "fold",
          split_mode: "even_on_duty",
          shop_day_units: foldSplit.shop_day_folds,
          eligible_count: foldSplit.on_duty_count,
          auto_share: foldSplit.auto_fold_share,
          override: foldShareOverride,
          effective_units: foldSplit.effective_fold_share,
          rate: foldRate,
          amount: dayFoldCommission,
          is_enabled: true,
        },
      ];
      const foldAcc = summaryAccumByCode.get("fold");
      if (foldAcc) {
        foldAcc.total_units = round2(
          foldAcc.total_units + foldSplit.effective_fold_share
        );
        foldAcc.total_amount = round2(foldAcc.total_amount + dayFoldCommission);
      }
    }

    const dayTotal = round2(dayBasicPay + dayOtPay + dayCommissionTotal);

    totalDaysSum += dayFraction;
    basicPaySum += dayBasicPay;
    totalOtHoursSum += otHours;
    otPaySum += dayOtPay;
    totalFoldsSum += foldSplit.effective_fold_share;
    foldCommissionSum += dayFoldCommission;
    totalCommissionSum += dayCommissionTotal;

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
      commissions: dayCommissions,
      day_commission_total: dayCommissionTotal,
      day_total: dayTotal,
    });
  }

  const total_days = round2(totalDaysSum);
  const basic_pay = round2(basicPaySum);
  const total_ot_hours = round2(totalOtHoursSum);
  const ot_pay = round2(otPaySum);
  const total_folds = round2(totalFoldsSum);
  const fold_commission = round2(foldCommissionSum);
  const total_commission = round2(totalCommissionSum);
  const gross_pay = round2(basic_pay + ot_pay + total_commission);

  const commission_rates_snapshot = resolvedWorkerRates.map((r) => ({
    commission_type_id: r.commission_type_id,
    code: r.code,
    name: r.name,
    unit_label: r.unit_label,
    split_mode: r.split_mode,
    calc_mode: r.calc_mode ?? "per_unit_rate",
    rate: r.rate,
    is_enabled: r.is_enabled,
  }));

  const commission_summary = [...summaryAccumByCode.values()].map((item) => ({
    commission_type_id: item.commission_type_id,
    code: item.code,
    name: item.name,
    unit_label: item.unit_label,
    split_mode: item.split_mode,
    calc_mode: item.calc_mode ?? "per_unit_rate",
    rate: item.rate,
    is_enabled: item.is_enabled,
    total_units: round2(item.total_units),
    total_amount: round2(item.total_amount),
  }));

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
    commission_rates_snapshot,
    commission_summary,
    total_days,
    basic_pay,
    total_ot_hours,
    ot_pay,
    total_folds,
    fold_commission,
    total_commission,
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
  const foldRateSnapshot = round2(Number(row.fold_rate_snapshot ?? 0));
  const totalFolds = round2(Number(row.total_folds ?? 0));
  const foldCommission = round2(Number(row.fold_commission ?? 0));

  const parsedRatesSnapshot = parseJsonArray(row.commission_rates_snapshot);
  const parsedSummary = parseJsonArray(row.commission_summary);
  const rawTotalCommission =
    row.total_commission !== undefined && row.total_commission !== null
      ? round2(Number(row.total_commission))
      : null;

  const totalCommission =
    rawTotalCommission !== null && (rawTotalCommission > 0 || parsedSummary.length > 0)
      ? rawTotalCommission
      : foldCommission;

  const commissionRatesSnapshot =
    parsedRatesSnapshot.length > 0
      ? parsedRatesSnapshot
      : foldRateSnapshot > 0
        ? [
            {
              commission_type_id: null,
              code: "fold",
              name: "Fold",
              unit_label: "fold",
              split_mode: "even_on_duty",
              rate: foldRateSnapshot,
              is_enabled: true,
            },
          ]
        : [];

  const commissionSummary =
    parsedSummary.length > 0
      ? parsedSummary
      : foldCommission > 0 || totalFolds > 0
        ? [
            {
              commission_type_id: null,
              code: "fold",
              name: "Fold",
              unit_label: "fold",
              split_mode: "even_on_duty",
              rate: foldRateSnapshot,
              is_enabled: true,
              total_units: totalFolds,
              total_amount: foldCommission,
            },
          ]
        : [];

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
    fold_rate_snapshot: foldRateSnapshot,
    commission_rates_snapshot: commissionRatesSnapshot,
    commission_summary: commissionSummary,
    total_days: round2(Number(row.total_days ?? 0)),
    basic_pay: round2(Number(row.basic_pay ?? 0)),
    total_ot_hours: round2(Number(row.total_ot_hours ?? 0)),
    ot_pay: round2(Number(row.ot_pay ?? 0)),
    total_folds: totalFolds,
    fold_commission: foldCommission,
    total_commission: totalCommission,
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
