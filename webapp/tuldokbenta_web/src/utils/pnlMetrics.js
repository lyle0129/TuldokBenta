// utils/pnlMetrics.js
// Pure Consolidated Gross–Expense–Net Profit & Loss calculation engine.
// Kept free of React so every calculation is directly unit-testable.

import {
  localRangeBounds,
  shiftDay,
  toISODate,
} from "./dateRange";
import { filterSales } from "./filterSales";
import { formatCurrency, saleTotal } from "./format";
import { bucketKey, bucketLabel, outstandingAsOf } from "./reportMetrics";

export const PNL_BASIS = Object.freeze({
  CASH: "cash",
  ACCRUAL: "accrual",
});

export const BASIS_LABELS = Object.freeze({
  [PNL_BASIS.CASH]: "Basis: Cash (Collected)",
  [PNL_BASIS.ACCRUAL]: "Basis: Accrual (Booked)",
});

export const PNL_DATE_PRESETS = Object.freeze([
  { id: "today", label: "Today" },
  { id: "this_week", label: "This Week" },
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "this_year", label: "This Year" },
]);

/**
 * Rounds a numeric value to 2 decimal places (centavos), normalizing `-0` to `0`.
 *
 * @param {number|string} value
 * @returns {number}
 */
export const round2 = (value) => {
  const num = Number(value) || 0;
  const abs = Math.abs(num);
  const rounded =
    Math.sign(num) * (Math.round((abs + Number.EPSILON) * 100) / 100);
  return rounded === 0 ? 0 : rounded;
};

/**
 * Formats a peso amount with a leading minus sign for losses/reversals
 * (e.g. `-₱500.00` instead of `₱-500.00`).
 *
 * @param {number|string} value
 * @returns {string}
 */
export const formatSignedCurrency = (value) => {
  const num = round2(value);
  if (num < 0) return `-${formatCurrency(Math.abs(num))}`;
  return formatCurrency(num);
};

/**
 * Returns the inclusive `{ from, to }` ISO date pair for a P&L toolbar preset.
 * Built from local calendar fields throughout.
 *
 * @param {string} preset
 * @param {Date} [now]
 * @returns {{ from: string, to: string }}
 */
export const pnlPresetRange = (preset, now = new Date()) => {
  const today = toISODate(now);
  const year = now.getFullYear();
  const month = now.getMonth();

  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "this_week": {
      const start = new Date(now);
      start.setDate(now.getDate() - now.getDay());
      return { from: toISODate(start), to: today };
    }
    case "last_month": {
      const start = new Date(year, month - 1, 1);
      const end = new Date(year, month, 0);
      return { from: toISODate(start), to: toISODate(end) };
    }
    case "this_year": {
      const start = new Date(year, 0, 1);
      return { from: toISODate(start), to: today };
    }
    case "this_month":
    default: {
      const start = new Date(year, month, 1);
      return { from: toISODate(start), to: today };
    }
  }
};

/**
 * Matches an `{ from, to }` pair back to a named P&L preset, or `"custom"`.
 *
 * @param {string} fromISO
 * @param {string} toISO
 * @param {Date} [now]
 * @returns {string}
 */
export const matchPnlPreset = (fromISO, toISO, now = new Date()) => {
  const hit = PNL_DATE_PRESETS.find(({ id }) => {
    const range = pnlPresetRange(id, now);
    return range.from === fromISO && range.to === toISO;
  });
  return hit ? hit.id : "custom";
};

/**
 * Normalizes an expense's calendar date (`DATE` column or ISO string) to `"YYYY-MM-DD"`
 * without UTC-to-local day shifting.
 *
 * @param {Date|string} value
 * @returns {string|null}
 */
export const normalizeExpenseDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : toISODate(value);
  }
  const str = String(value).trim();
  const isoPrefix = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) return isoPrefix[1];
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? null : toISODate(parsed);
};

/**
 * Computes the calendar bucket key for an expense date without shifting `DATE`
 * strings across browser timezones.
 *
 * @param {Date|string} expenseDate
 * @param {"daily"|"weekly"|"monthly"|"yearly"} granularity
 * @returns {string|null}
 */
export const expenseBucketKey = (expenseDate, granularity = "daily") => {
  const isoDay = normalizeExpenseDate(expenseDate);
  if (!isoDay) return null;
  return bucketKey(`${isoDay}T12:00:00`, granularity);
};

/**
 * Filters active expenses by `[from, to]`, optional `categoryId`, `source`,
 * and search query `q` (matching `category_name` or `notes`).
 *
 * @param {object[]} expenses
 * @param {object} [filters]
 * @returns {object[]}
 */
export const filterExpenses = (
  expenses = [],
  { from, to, categoryId = "", source = "all", q = "" } = {}
) => {
  const normalizedCat =
    categoryId !== undefined && categoryId !== null && categoryId !== ""
      ? String(categoryId)
      : "";
  const normalizedSource = source && source !== "all" ? String(source) : "";
  const term = typeof q === "string" ? q.trim().toLowerCase() : "";

  return expenses
    .filter((exp) => {
      if (!exp || exp.deleted_at) return false;

      const day = normalizeExpenseDate(exp.expense_date);
      if (from && (!day || day < from)) return false;
      if (to && (!day || day > to)) return false;

      if (normalizedCat && String(exp.category_id ?? "") !== normalizedCat) {
        return false;
      }
      if (normalizedSource && (exp.source || "manual") !== normalizedSource) {
        return false;
      }
      if (term) {
        const cat = (exp.category_name || "").toLowerCase();
        const notes = (exp.notes || "").toLowerCase();
        if (!cat.includes(term) && !notes.includes(term)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const da = normalizeExpenseDate(a.expense_date) || "";
      const db = normalizeExpenseDate(b.expense_date) || "";
      if (db !== da) return db.localeCompare(da);
      return Number(b.id || 0) - Number(a.id || 0);
    });
};

/**
 * Builds chronologically ordered Gross vs. Expenses vs. Net trend buckets
 * across `[from, to]`.
 *
 * @param {object} params
 * @param {object[]} params.sales       active gross sales population (collected or booked)
 * @param {object[]} params.expenses    filtered expenses
 * @param {string} params.from          "YYYY-MM-DD"
 * @param {string} params.to            "YYYY-MM-DD"
 * @param {"cash"|"accrual"} [params.basis]
 * @param {"daily"|"weekly"|"monthly"|"yearly"} [params.granularity]
 */
export const buildPnlTrend = ({
  sales = [],
  expenses = [],
  from,
  to,
  basis = PNL_BASIS.CASH,
  granularity = "daily",
} = {}) => {
  const buckets = new Map();

  const bucketFor = (key) => {
    if (!buckets.has(key)) {
      buckets.set(key, {
        bucketKey: key,
        period: key,
        label: bucketLabel(key, granularity),
        displayPeriod: bucketLabel(key, granularity),
        gross: 0,
        expenses: 0,
        net: 0,
        salesCount: 0,
        expenseCount: 0,
      });
    }
    return buckets.get(key);
  };

  if (from && to && from <= to) {
    for (let day = from; day <= to; day = shiftDay(day, 1)) {
      const key = bucketKey(`${day}T12:00:00`, granularity);
      if (!key) break;
      bucketFor(key);
    }
  }

  const dateField = basis === PNL_BASIS.ACCRUAL ? "created_at" : "paid_at";
  for (const sale of sales) {
    const key = bucketKey(sale?.[dateField], granularity);
    if (!key) continue;
    const bucket = bucketFor(key);
    bucket.gross += saleTotal(sale);
    bucket.salesCount += 1;
  }

  for (const exp of expenses) {
    const key = expenseBucketKey(exp?.expense_date, granularity);
    if (!key) continue;
    const bucket = bucketFor(key);
    bucket.expenses += Number(exp.amount) || 0;
    bucket.expenseCount += 1;
  }

  return [...buckets.values()]
    .sort((a, b) => a.bucketKey.localeCompare(b.bucketKey))
    .map((bucket) => {
      const gross = round2(bucket.gross);
      const expTotal = round2(bucket.expenses);
      return {
        ...bucket,
        gross,
        expenses: expTotal,
        net: round2(gross - expTotal),
      };
    });
};

/**
 * Groups filtered expenses by category name, sorted by `total DESC`.
 *
 * @param {object[]} expenses
 * @param {number} totalExpenses
 * @param {number} grossSales
 * @returns {Array<{categoryId: number|null, categoryName: string, count: number, total: number, pctOfExpenses: number|null, pctOfGross: number|null}>}
 */
export const buildCategoryBreakdown = (
  expenses = [],
  totalExpenses = 0,
  grossSales = 0
) => {
  const groups = new Map();

  for (const exp of expenses) {
    const rawName = (exp?.category_name || "").trim() || "Uncategorized";
    const key = rawName.toLowerCase();
    if (!groups.has(key)) {
      groups.set(key, {
        categoryId: exp?.category_id ?? null,
        categoryName: rawName,
        count: 0,
        total: 0,
      });
    }
    const entry = groups.get(key);
    entry.count += 1;
    entry.total += Number(exp?.amount) || 0;
  }

  const roundedTotalExpenses = round2(totalExpenses);
  const roundedGross = round2(grossSales);

  return [...groups.values()]
    .map((entry) => {
      const total = round2(entry.total);
      return {
        ...entry,
        total,
        pctOfExpenses:
          roundedTotalExpenses === 0
            ? null
            : round2((total / roundedTotalExpenses) * 100),
        pctOfGross:
          roundedGross === 0 ? null : round2((total / roundedGross) * 100),
      };
    })
    .sort(
      (a, b) =>
        b.total - a.total || a.categoryName.localeCompare(b.categoryName)
    );
};

/**
 * Computes the complete consolidated Gross–Expense–Net P&L model for `[from, to]`.
 *
 * @param {object} params
 * @param {object[]} [params.windowSales]  closed sales covering the report window
 * @param {object[]} [params.openSales]    unpaid open sales
 * @param {object[]} [params.expenses]     expenses in scope
 * @param {string}   params.from           "YYYY-MM-DD"
 * @param {string}   params.to             "YYYY-MM-DD"
 * @param {"cash"|"accrual"} [params.basis]
 * @param {"daily"|"weekly"|"monthly"|"yearly"} [params.granularity]
 * @param {string|number} [params.categoryId]
 * @param {string}   [params.source]
 * @param {string}   [params.q]            expense search query (category_name or notes)
 * @param {string}   [params.salesQuery]   optional sales search query
 */
export const computePnlReport = ({
  windowSales = [],
  openSales = [],
  expenses = [],
  from,
  to,
  basis = PNL_BASIS.CASH,
  granularity = "daily",
  categoryId = "",
  source = "all",
  q = "",
  salesQuery = "",
} = {}) => {
  const activeBasis =
    basis === PNL_BASIS.ACCRUAL ? PNL_BASIS.ACCRUAL : PNL_BASIS.CASH;
  const basisLabel = BASIS_LABELS[activeBasis];

  const { start, end } = localRangeBounds(from, to);

  const scopedWindowSales = salesQuery
    ? filterSales(windowSales, salesQuery)
    : windowSales;
  const scopedOpenSales = salesQuery
    ? filterSales(openSales, salesQuery)
    : openSales;

  const collectedSales = scopedWindowSales.filter((sale) => {
    if (!sale?.paid_at) return false;
    const paid = new Date(sale.paid_at);
    return !Number.isNaN(paid.getTime()) && paid >= start && paid <= end;
  });

  const inCreatedRange = (sale) => {
    if (!sale?.created_at) return false;
    const created = new Date(sale.created_at);
    return !Number.isNaN(created.getTime()) && created >= start && created <= end;
  };

  const bookedSales = [
    ...scopedWindowSales.filter(inCreatedRange),
    ...scopedOpenSales.filter(inCreatedRange),
  ];

  const owedSource = [...scopedWindowSales, ...scopedOpenSales];
  const outstandingSales = outstandingAsOf(owedSource, end);

  const sumSales = (list) =>
    round2(list.reduce((sum, sale) => sum + saleTotal(sale), 0));

  const collectedTotal = sumSales(collectedSales);
  const bookedTotal = sumSales(bookedSales);
  const outstandingTotal = sumSales(outstandingSales);

  const activeSales =
    activeBasis === PNL_BASIS.ACCRUAL ? bookedSales : collectedSales;
  const grossSales =
    activeBasis === PNL_BASIS.ACCRUAL ? bookedTotal : collectedTotal;

  const filteredExpenses = filterExpenses(expenses, {
    from,
    to,
    categoryId,
    source,
    q,
  });

  let rawExpensesTotal = 0;
  let regularExpensesTotal = 0;
  let regularExpensesCount = 0;
  let adjustmentExpensesTotal = 0;
  let adjustmentExpensesCount = 0;

  for (const exp of filteredExpenses) {
    const amt = Number(exp.amount) || 0;
    rawExpensesTotal += amt;
    if (exp.is_adjustment) {
      adjustmentExpensesTotal += amt;
      adjustmentExpensesCount += 1;
    } else {
      regularExpensesTotal += amt;
      regularExpensesCount += 1;
    }
  }

  const totalExpenses = round2(rawExpensesTotal);
  const netProfit = round2(grossSales - totalExpenses);
  const netMarginPct =
    grossSales === 0 ? null : round2((netProfit / grossSales) * 100);

  const trend = buildPnlTrend({
    sales: activeSales,
    expenses: filteredExpenses,
    from,
    to,
    basis: activeBasis,
    granularity,
  });

  const categoryBreakdown = buildCategoryBreakdown(
    filteredExpenses,
    totalExpenses,
    grossSales
  );

  return {
    basis: activeBasis,
    basisLabel,
    rangeEnd: end,
    grossSales,
    grossCount: activeSales.length,
    collectedTotal,
    collectedCount: collectedSales.length,
    bookedTotal,
    bookedCount: bookedSales.length,
    outstandingTotal,
    outstandingCount: outstandingSales.length,
    totalExpenses,
    expenseCount: filteredExpenses.length,
    regularExpensesTotal: round2(regularExpensesTotal),
    regularExpensesCount,
    adjustmentExpensesTotal: round2(adjustmentExpensesTotal),
    adjustmentExpensesCount,
    netProfit,
    netMarginPct,
    activeSales,
    collectedSales,
    bookedSales,
    outstandingSales,
    filteredExpenses,
    trend,
    categoryBreakdown,
  };
};
