// utils/expenses.js
// Pure validation, normalization, and starter template helpers for
// expense_categories and expenses (ADR-007).

import { badRequest } from "./saleItems.js";

export const CATEGORY_CODE_MAX = 60;
export const CATEGORY_NAME_MAX = 100;
export const MAX_EXPENSE_AMOUNT = 9_999_999_999.99;
export const MAX_EXPENSE_LIST_LIMIT = 1000;
export const DEFAULT_EXPENSE_PAGE_SIZE = 20;
export const MAX_IMPORT_CHECK_HASHES = 2000;
export const MAX_IMPORT_ROWS = 500;
export const IMPORT_HASH_MAX = 64;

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
 * Parses an optional `paginated` query flag (`true`/`1` -> `true`,
 * empty/`false`/`0` -> `false`, anything else -> 400).
 */
export const parsePaginatedFlag = (raw) => {
  if (raw === undefined || raw === null || raw === "") return false;
  if (typeof raw === "boolean") return raw;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === "" || normalized === "false" || normalized === "0") {
    return false;
  }
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  throw badRequest("paginated must be true or false");
};

/**
 * Escapes `!`, `%`, and `_` for SQL `ILIKE ... ESCAPE '!'` predicates.
 */
export const escapeLikePattern = (value) =>
  String(value).replace(/[!%_]/g, "!$&");

/**
 * Validates and deduplicates `{ hashes }` for `POST /api/expenses/import/check`.
 */
export const parseImportCheckHashes = (raw) => {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw badRequest("hashes must be a non-empty array");
  }
  if (raw.length > MAX_IMPORT_CHECK_HASHES) {
    throw badRequest(
      `Too many hashes — ${MAX_IMPORT_CHECK_HASHES} at most per check`
    );
  }

  const unique = new Set();
  for (let i = 0; i < raw.length; i += 1) {
    const val = raw[i];
    if (typeof val !== "string") {
      throw badRequest(`hashes[${i}] must be a non-empty string`);
    }
    const trimmed = val.trim();
    if (!trimmed || trimmed.length > IMPORT_HASH_MAX) {
      throw badRequest(
        `hashes[${i}] must be between 1 and ${IMPORT_HASH_MAX} characters`
      );
    }
    unique.add(trimmed);
  }

  return Array.from(unique);
};

/**
 * Parses an optional `recorded_at` ISO/date timestamp string into an ISO UTC
 * string, returning `null` when omitted so Postgres defaults to `NOW()`.
 */
export const parseRecordedAt = (value, fieldName = "recorded_at") => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw badRequest(`${fieldName} must be a valid timestamp string`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw badRequest(`${fieldName} is not a valid timestamp`);
  }
  return parsed.toISOString();
};

/**
 * Validates an optional `import_hash` string (max 64 chars, blank -> `null`).
 */
export const parseOptionalImportHash = (value, fieldName = "import_hash") => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw badRequest(`${fieldName} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > IMPORT_HASH_MAX) {
    throw badRequest(
      `${fieldName} is too long — ${IMPORT_HASH_MAX} characters at most`
    );
  }
  return trimmed;
};

/**
 * Allocates a unique category `code` (`<= 60` chars) against `usedCodes`
 * so distinct category names whose slugs collide never trigger a 23505 error.
 */
export const allocateUniqueCategoryCode = (name, usedCodes) => {
  const base = slugifyCategoryCode(name) || "category";
  if (!usedCodes.has(base)) {
    usedCodes.add(base);
    return base;
  }

  let suffixIndex = 2;
  while (true) {
    const suffix = `-${suffixIndex}`;
    const stem = base.slice(0, CATEGORY_CODE_MAX - suffix.length).replace(/-+$/g, "");
    const candidate = `${stem || "cat"}${suffix}`;
    if (!usedCodes.has(candidate)) {
      usedCodes.add(candidate);
      return candidate;
    }
    suffixIndex += 1;
  }
};

/**
 * Validates a bulk CSV import payload (`rows`), returning normalized rows plus
 * batch summary `{ rows, totalAmount, dateRange }`.
 * Negative amounts automatically tag `is_adjustment = true`.
 */
export const parseBulkImportRows = (rawRows) => {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw badRequest("rows must be a non-empty array");
  }
  if (rawRows.length > MAX_IMPORT_ROWS) {
    throw badRequest(
      `Too many rows — ${MAX_IMPORT_ROWS} rows at most per import batch`
    );
  }

  const normalized = [];
  const seenHashes = new Set();
  let totalAmount = 0;
  let minDate = null;
  let maxDate = null;

  for (let i = 0; i < rawRows.length; i += 1) {
    const row = rawRows[i];
    const rowLabel = `Row ${i + 1}`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw badRequest(`${rowLabel} must be an object`);
    }

    const expenseDate = parseExpenseDate(
      row.expense_date,
      `${rowLabel} expense_date`
    );
    const recordedAt = parseRecordedAt(
      row.recorded_at,
      `${rowLabel} recorded_at`
    );
    const categoryName = normalizeCategoryName(
      row.category_name,
      `${rowLabel} category_name`
    );

    const requestedAdjustment =
      row.is_adjustment === undefined
        ? false
        : parseIsAdjustment(row.is_adjustment, false);

    let amount;
    try {
      // Allow negative amounts on import; negative values auto-tag is_adjustment.
      amount = parseExpenseAmount(row.amount, { isAdjustment: true });
    } catch (err) {
      throw badRequest(`${rowLabel}: ${err.message}`);
    }

    const isAdjustment = amount < 0 ? true : requestedAdjustment;

    let notes;
    try {
      notes = normalizeExpenseNotes(row.notes);
    } catch (err) {
      throw badRequest(`${rowLabel}: ${err.message}`);
    }

    const importHash = parseOptionalImportHash(
      row.import_hash,
      `${rowLabel} import_hash`
    );

    if (importHash) {
      if (seenHashes.has(importHash)) {
        const dupErr = new Error(
          `${rowLabel} duplicates an import_hash already present in this batch`
        );
        dupErr.status = 409;
        throw dupErr;
      }
      seenHashes.add(importHash);
    }

    totalAmount += amount;
    if (minDate === null || expenseDate < minDate) minDate = expenseDate;
    if (maxDate === null || expenseDate > maxDate) maxDate = expenseDate;

    normalized.push({
      expense_date: expenseDate,
      recorded_at: recordedAt,
      category_name: categoryName,
      amount,
      notes,
      is_adjustment: isAdjustment,
      import_hash: importHash,
    });
  }

  return {
    rows: normalized,
    totalAmount: Number(totalAmount.toFixed(2)) || 0,
    dateRange: { from: minDate, to: maxDate },
  };
};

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
    const constraint = String(error?.constraint || "");
    if (
      constraint === "expenses_shop_import_hash_active_unique" ||
      String(error?.message || "").includes("expenses_shop_import_hash_active_unique")
    ) {
      return {
        status: 409,
        message: "One or more rows have already been imported into this shop",
      };
    }
    return { status: 409, message: duplicateMessage };
  }
  if (error?.code === "23514" || error?.code === "23503") {
    return { status: 400, message: "Invalid expense reference or constraint" };
  }
  return { status: 500, message: "Internal Server Error" };
};
