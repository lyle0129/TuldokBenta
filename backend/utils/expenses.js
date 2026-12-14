// utils/expenses.js
// Pure validation, normalization, and starter template helpers for
// expense_categories and expenses (ADR-007).

import { badRequest } from "./saleItems.js";

export const CATEGORY_CODE_MAX = 60;
export const CATEGORY_NAME_MAX = 100;
export const MAX_EXPENSE_AMOUNT = 9_999_999_999.99;
export const MAX_EXPENSE_LIST_LIMIT = 1000;

export const VALID_EXPENSE_SOURCES = Object.freeze([
  "manual",
  "csv_import",
  "payroll",
]);

export const STARTER_CATEGORY_TEMPLATES = Object.freeze({
  general_business: Object.freeze([
    "Rent",
    "Utilities",
    "Salaries & Wages",
    "Supplies",
    "Maintenance & Repairs",
    "Transportation",
    "Taxes & Permits",
    "Marketing",
    "Miscellaneous",
  ]),
  laundry_shop: Object.freeze([
    "Salary",
    "Rent",
    "Electricity",
    "Water",
    "Gas",
    "Detergent/fabcon",
    "Fab cologne",
    "Plastics",
    "Garbage",
    "Government Fees",
    "Miscellaneous",
  ]),
});

const TEMPLATE_ALIASES = Object.freeze({
  general: "general_business",
  general_business: "general_business",
  laundry: "laundry_shop",
  laundry_shop: "laundry_shop",
});

/**
 * Resolves a starter template key (`general` / `general_business` or
 * `laundry` / `laundry_shop`) into `{ key, names }`.
 */
export const resolveStarterTemplate = (raw) => {
  const normalized = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const key = TEMPLATE_ALIASES[normalized];
  if (!key) {
    throw badRequest(
      "Invalid template — choose 'general' (general_business) or 'laundry' (laundry_shop)"
    );
  }
  return { key, names: STARTER_CATEGORY_TEMPLATES[key] };
};

/**
 * Normalizes a category code or name into a lowercase hyphenated identifier
 * matching `VARCHAR(60)`.
 */
export const slugifyCategoryCode = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, CATEGORY_CODE_MAX)
    .replace(/-+$/g, "");

/**
 * Validates and trims an expense category name (1..100 chars).
 */
export const normalizeCategoryName = (value, fieldLabel = "Category name") => {
  if (typeof value !== "string") {
    throw badRequest(`${fieldLabel} is required`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw badRequest(`${fieldLabel} is required`);
  }
  if (trimmed.length > CATEGORY_NAME_MAX) {
    throw badRequest(
      `${fieldLabel} is too long — ${CATEGORY_NAME_MAX} characters at most`
    );
  }
  return trimmed;
};

/**
 * Parses a positive integer `:id` route parameter, returning `null` when invalid
 * so controllers can respond with 404.
 */
export const parsePositiveIntId = (raw) => {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * Parses an optional `category_id` payload field. Returns `null` when absent
 * or explicitly `null`, or a positive safe integer; throws 400 on invalid input.
 */
export const parseCategoryIdInput = (raw) => {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "number" && typeof raw !== "string") {
    throw badRequest("category_id must be a positive integer");
  }
  const trimmed = String(raw).trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    throw badRequest("category_id must be a positive integer");
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw badRequest("category_id must be a positive integer");
  }
  return parsed;
};

/**
 * Validates a strict `YYYY-MM-DD` Gregorian calendar date string (e.g. rejects
 * `2026-02-30` or `2025-02-29` with 400).
 */
export const parseExpenseDate = (value, fieldName = "expense_date") => {
  if (typeof value !== "string") {
    throw badRequest(`${fieldName} must be a YYYY-MM-DD date string`);
  }
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw badRequest(`${fieldName} must be in YYYY-MM-DD format`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw badRequest(`${fieldName} is not a valid calendar date`);
  }

  // Use setUTCFullYear to avoid JS Date's 0..99 -> 1900+year mapping.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw badRequest(`${fieldName} is not a valid calendar date`);
  }

  return trimmed;
};

/**
 * Validates `is_adjustment` strictly as a boolean.
 */
export const parseIsAdjustment = (value, defaultValue = false) => {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean") {
    throw badRequest("is_adjustment must be a boolean");
  }
  return value;
};

/**
 * Validates and rounds `amount` to 2 decimal places.
 * - Normal entries (`!isAdjustment`): must be strictly `> 0`.
 * - Adjustment / reversal entries (`isAdjustment === true`): any finite non-zero
 *   amount (negative or positive) is permitted.
 */
export const parseExpenseAmount = (value, { isAdjustment = false } = {}) => {
  if (value === undefined || value === null || typeof value === "boolean") {
    throw badRequest("Amount must be a valid number");
  }

  let num;
  if (typeof value === "number") {
    num = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
      throw badRequest("Amount must be a valid number");
    }
    num = Number(trimmed);
  } else {
    throw badRequest("Amount must be a valid number");
  }

  if (!Number.isFinite(num)) {
    throw badRequest("Amount must be a finite number");
  }
  if (Math.abs(num) > MAX_EXPENSE_AMOUNT) {
    throw badRequest("Amount exceeds the maximum allowed value");
  }

  const rounded = Number(num.toFixed(2)) || 0;
  if (!isAdjustment && rounded <= 0) {
    throw badRequest(
      "Amount must be greater than 0 unless marked as an adjustment"
    );
  }
  if (isAdjustment && rounded === 0) {
    throw badRequest("Adjustment amount cannot be 0");
  }

  return rounded;
};

/**
 * Normalizes optional expense notes (`undefined`, `null`, or blank -> `null`).
 */
export const normalizeExpenseNotes = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw badRequest("Notes must be text");
  }
  const trimmed = value.trim();
  return trimmed || null;
};

/**
 * Validates expense `source` against `['manual', 'csv_import', 'payroll']`.
 */
export const parseExpenseSource = (value, defaultValue = "manual") => {
  if (value === undefined || value === null || value === "") {
    return defaultValue;
  }
  if (typeof value !== "string") {
    throw badRequest("Invalid expense source");
  }
  const trimmed = value.trim();
  if (!VALID_EXPENSE_SOURCES.includes(trimmed)) {
    throw badRequest(
      `Invalid expense source — must be one of: ${VALID_EXPENSE_SOURCES.join(", ")}`
    );
  }
  return trimmed;
};

/**
 * Throws 400 when a referenced expense category does not exist or is soft-deleted
 * in the current shop.
 */
export const assertExpenseCategoryExists = (rows) => {
  if (!rows || rows.length === 0) {
    throw badRequest("Expense category not found or has been deleted");
  }
  return rows[0];
};

const parseStrictIntParam = (raw, fieldName, { min = 0 } = {}) => {
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw badRequest(
      `${fieldName} must be ${min >= 1 ? "a positive integer" : "a non-negative integer"}`
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min) {
    throw badRequest(
      `${fieldName} must be ${min >= 1 ? "a positive integer" : "a non-negative integer"}`
    );
  }
  return parsed;
};

/**
 * Parses and validates `GET /api/expenses` query parameters:
 * `from`, `to`, `category_id`, `source`, `q`, `limit`, `offset`.
 */
export const parseExpenseListQuery = (query = {}) => {
  const hasValue = (v) => v !== undefined && v !== null && String(v).trim() !== "";

  const from = hasValue(query.from)
    ? parseExpenseDate(String(query.from), "from")
    : null;
  const to = hasValue(query.to) ? parseExpenseDate(String(query.to), "to") : null;

  if (from && to && from > to) {
    throw badRequest("`from` date cannot be after `to` date");
  }

  const categoryId = hasValue(query.category_id)
    ? parseCategoryIdInput(query.category_id)
    : null;

  const source = hasValue(query.source)
    ? parseExpenseSource(String(query.source), null)
    : null;

  let q = null;
  if (query.q !== undefined && query.q !== null) {
    const trimmed = String(query.q).trim();
    q = trimmed || null;
  }

  const limit = hasValue(query.limit)
    ? Math.min(
        parseStrictIntParam(query.limit, "limit", { min: 1 }),
        MAX_EXPENSE_LIST_LIMIT
      )
    : null;

  const offset = hasValue(query.offset)
    ? parseStrictIntParam(query.offset, "offset", { min: 0 })
    : 0;

  return {
    from,
    to,
    category_id: categoryId,
    source,
    q,
    limit,
    offset,
  };
};

/**
 * Escapes `!`, `%`, and `_` for SQL `ILIKE ... ESCAPE '!'` predicates.
 */
export const escapeLikePattern = (value) =>
  String(value).replace(/[!%_]/g, "!$&");

/**
 * Converts validation/Postgres errors thrown in expense controllers into
 * `{ status, message }` HTTP responses.
 */
export const toExpenseErrorResponse = (
  error,
  duplicateMessage = "A conflicting active record already exists"
) => {
  if (error?.status === 400 || error?.status === 404 || error?.status === 409) {
    return { status: error.status, message: error.message };
  }
  if (error?.code === "23505") {
    return { status: 409, message: duplicateMessage };
  }
  if (error?.code === "23514" || error?.code === "23503") {
    return { status: 400, message: "Invalid expense reference or constraint" };
  }
  return { status: 500, message: "Internal Server Error" };
};
