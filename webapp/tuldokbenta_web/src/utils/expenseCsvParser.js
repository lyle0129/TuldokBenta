// utils/expenseCsvParser.js
// Pure RFC-4180 CSV parser, anomaly detector, and deterministic SHA-256
// import_hash generator for 2-step expense CSV imports (ADR-007).

import Papa from "papaparse";

export const MAX_EXPENSE_AMOUNT = 9_999_999_999.99;
export const CATEGORY_NAME_MAX = 100;

const FIELD_ALIASES = {
  recorded_at: ["timestamp", "recorded_at", "recorded at", "created_at", "created at"],
  expense_date: ["date of expense", "expense_date", "expense date", "date"],
  category_name: [
    "type of expense",
    "category_name",
    "category name",
    "category",
    "expense type",
  ],
  amount: ["amount", "total", "cost", "value"],
  notes: ["notes", "note", "description", "remarks", "memo"],
};

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (value, bits) => (value >>> bits) | (value << (32 - bits));

const sha256FallbackHex = (bytes) => {
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
};

/**
 * Computes a lowercase 64-char SHA-256 hex digest using Web Crypto when
 * available and falling back to a pure-JS FIPS 180-4 implementation.
 */
export const sha256Hex = async (input) => {
  const bytes = new TextEncoder().encode(String(input));
  if (globalThis.crypto?.subtle?.digest) {
    const buffer = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(buffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return sha256FallbackHex(bytes);
};

const isValidUtcDate = (year, month, day) => {
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
};

const formatIsoDate = (year, month, day) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/**
 * Parses `M/D/YYYY` (1- or 2-digit month/day, 1-to-4 digit year) or
 * `YYYY-MM-DD` into `{ iso: "YYYY-MM-DD", year, month, day }`, or `null`.
 */
export const parseCsvExpenseDate = (raw) => {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  let year;
  let month;
  let day;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{1,4})$/.exec(trimmed);
    if (!slashMatch) return null;
    month = Number(slashMatch[1]);
    day = Number(slashMatch[2]);
    year = Number(slashMatch[3]);
  }

  if (!isValidUtcDate(year, month, day)) return null;
  return {
    iso: formatIsoDate(year, month, day),
    year,
    month,
    day,
  };
};

/**
 * Parses a sheet `Timestamp` value into `{ iso, year }` deterministically.
 */
export const parseCsvTimestamp = (raw) => {
  if (raw === undefined || raw === null) return { iso: null, year: null };
  const trimmed = String(raw).trim();
  if (!trimmed) return { iso: null, year: null };

  const slashMatch =
    /^(\d{1,2})\/(\d{1,2})\/(\d{1,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?)?$/i.exec(
      trimmed
    );
  if (slashMatch) {
    const month = Number(slashMatch[1]);
    const day = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    if (!isValidUtcDate(year, month, day)) return { iso: null, year: null };

    let hour = slashMatch[4] ? Number(slashMatch[4]) : 0;
    const minute = slashMatch[5] ? Number(slashMatch[5]) : 0;
    const second = slashMatch[6] ? Number(slashMatch[6]) : 0;
    const meridiem = slashMatch[7] ? slashMatch[7].toUpperCase() : null;

    if (meridiem) {
      if (hour < 1 || hour > 12) return { iso: null, year: null };
      if (meridiem === "AM" && hour === 12) hour = 0;
      else if (meridiem === "PM" && hour !== 12) hour += 12;
    } else if (hour > 23) {
      return { iso: null, year: null };
    }

    if (minute > 59 || second > 59) return { iso: null, year: null };

    const d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    d.setUTCHours(hour, minute, second, 0);
    return { iso: d.toISOString(), year };
  }

  const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDateOnly) {
    const year = Number(isoDateOnly[1]);
    const month = Number(isoDateOnly[2]);
    const day = Number(isoDateOnly[3]);
    if (!isValidUtcDate(year, month, day)) return { iso: null, year: null };
    const d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    d.setUTCHours(0, 0, 0, 0);
    return { iso: d.toISOString(), year };
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return { iso: null, year: null };
  return { iso: parsed.toISOString(), year: parsed.getUTCFullYear() };
};

/**
 * Parses a CSV amount string stripping currency symbols (`₱`, `$`, `PHP`),
 * commas, and whitespace. Supports negative numbers and `(1,234.50)` format.
 * Returns a 2dp number or `null` when missing, zero, or invalid.
 */
export const parseCsvAmount = (raw) => {
  if (raw === undefined || raw === null || typeof raw === "boolean") {
    return null;
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || Math.abs(raw) > MAX_EXPENSE_AMOUNT) {
      return null;
    }
    const rounded = Number(raw.toFixed(2)) || 0;
    return rounded === 0 ? null : rounded;
  }

  let cleaned = String(raw).trim();
  if (!cleaned) return null;

  let isParenNegative = false;
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    isParenNegative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }

  cleaned = cleaned.replace(/php/gi, "").replace(/[₱$,\s]/g, "");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) {
    return null;
  }

  let num = Number(cleaned);
  if (isParenNegative) num = -Math.abs(num);
  if (!Number.isFinite(num) || Math.abs(num) > MAX_EXPENSE_AMOUNT) {
    return null;
  }
  const rounded = Number(num.toFixed(2)) || 0;
  return rounded === 0 ? null : rounded;
};

/**
 * Detects column indices from CSV header cells case-insensitively and
 * whitespace-trimmed. Exact canonical headers win over secondary aliases.
 */
export const detectColumnMapping = (headers = []) => {
  const normalized = headers.map((h) => String(h ?? "").trim().toLowerCase());
  const mapping = {
    recorded_at: null,
    expense_date: null,
    category_name: null,
    amount: null,
    notes: null,
  };
  const used = new Set();

  // Pass 1: exact canonical alias match (index 0 in FIELD_ALIASES)
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    const primary = aliases[0];
    const idx = normalized.findIndex((h, i) => !used.has(i) && h === primary);
    if (idx !== -1) {
      mapping[field] = idx;
      used.add(idx);
    }
  }

  // Pass 2: secondary aliases for unmapped fields
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (mapping[field] !== null) continue;
    for (const alias of aliases.slice(1)) {
      const idx = normalized.findIndex((h, i) => !used.has(i) && h === alias);
      if (idx !== -1) {
        mapping[field] = idx;
        used.add(idx);
        break;
      }
    }
  }

  return mapping;
};

const resolveColumnMapping = (headers, override) => {
  const detected = detectColumnMapping(headers);
  if (!override) return detected;

  const next = { ...detected };
  for (const field of Object.keys(FIELD_ALIASES)) {
    if (!Object.hasOwn(override, field)) continue;
    const val = override[field];
    if (val === null || val === "" || val === undefined) {
      next[field] = null;
    } else if (typeof val === "number" && Number.isInteger(val) && val >= 0) {
      next[field] = val < headers.length ? val : null;
    } else if (typeof val === "string") {
      const target = val.trim().toLowerCase();
      const idx = headers.findIndex(
        (h) => String(h ?? "").trim().toLowerCase() === target
      );
      next[field] = idx !== -1 ? idx : null;
    }
  }
  return next;
};

/**
 * Classifies suspicious years (`year < 2020` or `|expenseYear - timestampYear| > 1`)
 * and proposes a one-click `suggestedDate` preserving month and day.
 */
export const evaluateDateAnomaly = (
  expenseDateIso,
  timestampYear,
  fallbackYear = new Date().getFullYear()
) => {
  if (!expenseDateIso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expenseDateIso);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const isPre2020 = year < 2020;
  const isTimestampDrift =
    timestampYear !== null && Math.abs(year - timestampYear) > 1;

  if (!isPre2020 && !isTimestampDrift) return null;

  const suggestedYear = timestampYear !== null ? timestampYear : fallbackYear;
  let suggestedDate = null;
  if (isValidUtcDate(suggestedYear, month, day)) {
    suggestedDate = formatIsoDate(suggestedYear, month, day);
  } else if (month === 2 && day === 29 && isValidUtcDate(suggestedYear, 2, 28)) {
    suggestedDate = formatIsoDate(suggestedYear, 2, 28);
  }

  return {
    actualYear: year,
    suggestedYear,
    suggestedDate,
    reason: isTimestampDrift
      ? `Date year (${year}) differs from timestamp year (${timestampYear})`
      : `Date year (${year}) is before 2020`,
  };
};

const validateRowFields = ({
  expenseDate,
  categoryName,
  amount,
  timestampYear,
}) => {
  const errors = [];
  if (!expenseDate) {
    errors.push("Missing or invalid expense date");
  }
  if (!categoryName) {
    errors.push("Category is required");
  } else if (categoryName.length > CATEGORY_NAME_MAX) {
    errors.push(`Category exceeds ${CATEGORY_NAME_MAX} characters`);
  }
  if (amount === null) {
    errors.push("Amount must be a non-zero number");
  }

  const hasError = errors.length > 0;
  const dateAnomaly = !hasError || expenseDate
    ? evaluateDateAnomaly(expenseDate, timestampYear)
    : null;
  const isReversal = amount !== null && amount < 0;

  return {
    errors,
    hasError,
    dateAnomaly,
    isReversal,
    is_adjustment: isReversal,
  };
};

/**
 * Re-validates a parsed row after an inline UI edit (date fix, category edit,
 * or amount edit) while preserving its deterministic `import_hash`.
 */
export const reclassifyImportRow = (row, patch = {}) => {
  const nextRawDate = Object.hasOwn(patch, "expense_date")
    ? patch.expense_date
    : row.expense_date;
  const parsedDate = parseCsvExpenseDate(nextRawDate);
  const expenseDate = parsedDate ? parsedDate.iso : null;

  const nextCategory = Object.hasOwn(patch, "category_name")
    ? String(patch.category_name ?? "").trim()
    : row.category_name;

  const nextAmount = Object.hasOwn(patch, "amount")
    ? parseCsvAmount(patch.amount)
    : row.amount;

  const nextNotes = Object.hasOwn(patch, "notes")
    ? (() => {
        const trimmed = String(patch.notes ?? "").trim();
        return trimmed || null;
      })()
    : row.notes;

  const classification = validateRowFields({
    expenseDate,
    categoryName: nextCategory,
    amount: nextAmount,
    timestampYear: row.timestampYear ?? null,
  });

  const requestedChecked = Object.hasOwn(patch, "checked")
    ? Boolean(patch.checked)
    : row.hasError && !classification.hasError && !row.isDuplicate
      ? true
      : row.checked;

  return {
    ...row,
    expense_date: expenseDate ?? (nextRawDate ? String(nextRawDate).trim() : ""),
    category_name: nextCategory,
    amount: nextAmount,
    notes: nextNotes,
    ...classification,
    checked: classification.hasError ? false : requestedChecked,
  };
};

/**
 * Applies `existingHashes` returned by `POST /api/expenses/import/check`,
 * flagging matching rows as duplicates and unchecking them by default.
 */
export const applyExistingHashes = (rows, existingHashes = []) => {
  const existingSet =
    existingHashes instanceof Set
      ? existingHashes
      : new Set(existingHashes || []);

  return rows.map((row) => {
    const isDuplicate = Boolean(row.import_hash && existingSet.has(row.import_hash));
    return {
      ...row,
      isDuplicate,
      checked: isDuplicate ? false : row.hasError ? false : row.checked,
    };
  });
};

/**
 * Summarizes row readiness, warnings, duplicates, net total, and missing
 * categories for the preview banner.
 */
export const summarizeImportRows = (rows = [], existingCategories = []) => {
  const existingLower = new Set(
    (existingCategories || [])
      .map((c) => String(c?.name ?? c ?? "").trim().toLowerCase())
      .filter(Boolean)
  );

  let readyCount = 0;
  let warningCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;
  let netTotal = 0;
  const newCategoryMap = new Map();

  for (const row of rows) {
    if (row.hasError) errorCount += 1;
    if (row.isDuplicate) duplicateCount += 1;
    if (row.dateAnomaly && !row.isDuplicate && !row.hasError) {
      warningCount += 1;
    }

    if (row.checked && !row.hasError) {
      readyCount += 1;
      netTotal += row.amount ?? 0;

      const lower = String(row.category_name || "").trim().toLowerCase();
      if (lower && !existingLower.has(lower) && !newCategoryMap.has(lower)) {
        newCategoryMap.set(lower, row.category_name.trim());
      }
    }
  }

  return {
    totalRows: rows.length,
    readyCount,
    warningCount,
    duplicateCount,
    errorCount,
    netTotal: Number(netTotal.toFixed(2)) || 0,
    newCategories: Array.from(newCategoryMap.values()),
  };
};

/**
 * Parses an RFC-4180 CSV string using `papaparse`, classifies anomalies and
 * reversals, and computes deterministic SHA-256 `import_hash` values.
 */
export const parseExpenseCsv = async (
  csvText,
  { mapping: mappingOverride = null, existingHashes = [] } = {}
) => {
  const cleanedText = String(csvText ?? "").replace(/^\uFEFF/, "");
  if (!cleanedText.trim()) {
    return {
      headers: [],
      mapping: {
        recorded_at: null,
        expense_date: null,
        category_name: null,
        amount: null,
        notes: null,
      },
      rows: [],
      parseErrors: [],
    };
  }

  const parsed = Papa.parse(cleanedText, {
    header: false,
    skipEmptyLines: "greedy",
  });

  const table = Array.isArray(parsed.data) ? parsed.data : [];
  if (table.length === 0) {
    return {
      headers: [],
      mapping: detectColumnMapping([]),
      rows: [],
      parseErrors: parsed.errors || [],
    };
  }

  const rawHeaders = Array.isArray(table[0]) ? table[0] : [];
  const headers = rawHeaders.map((h, i) => {
    const trimmed = String(h ?? "").trim();
    return trimmed || `Column ${i + 1}`;
  });
  const mapping = resolveColumnMapping(headers, mappingOverride);

  const cellAt = (cells, colIdx) => {
    if (colIdx === null || colIdx === undefined || colIdx < 0) return "";
    return cells[colIdx] === undefined || cells[colIdx] === null
      ? ""
      : String(cells[colIdx]);
  };

  const existingSet =
    existingHashes instanceof Set
      ? existingHashes
      : new Set(existingHashes || []);
  const occurrenceCounter = new Map();
  const rows = [];

  for (let i = 1; i < table.length; i += 1) {
    const cells = Array.isArray(table[i]) ? table[i] : [];
    const isCompletelyBlank = cells.every((c) => !String(c ?? "").trim());
    if (isCompletelyBlank) continue;

    const rawTimestamp = cellAt(cells, mapping.recorded_at).trim();
    const rawDate = cellAt(cells, mapping.expense_date).trim();
    const rawCategory = cellAt(cells, mapping.category_name).trim();
    const rawAmount = cellAt(cells, mapping.amount).trim();
    const rawNotes = cellAt(cells, mapping.notes).trim();

    const parsedTs = parseCsvTimestamp(rawTimestamp);
    const parsedDate = parseCsvExpenseDate(rawDate);
    const expenseDate = parsedDate ? parsedDate.iso : null;
    const amount = parseCsvAmount(rawAmount);
    const notes = rawNotes || null;

    const originalDateKey = expenseDate ?? rawDate;
    const amountKey = amount !== null ? amount.toFixed(2) : rawAmount;
    const tupleKey = JSON.stringify([
      parsedTs.iso ?? rawTimestamp,
      originalDateKey,
      rawCategory.toLowerCase(),
      amountKey,
      notes ?? "",
    ]);
    const occurrenceIndex = occurrenceCounter.get(tupleKey) ?? 0;
    occurrenceCounter.set(tupleKey, occurrenceIndex + 1);

    const hashPayload = JSON.stringify([
      parsedTs.iso ?? rawTimestamp,
      originalDateKey,
      rawCategory.toLowerCase(),
      amountKey,
      notes ?? "",
      occurrenceIndex,
    ]);
    const importHash = await sha256Hex(hashPayload);

    const classification = validateRowFields({
      expenseDate,
      categoryName: rawCategory,
      amount,
      timestampYear: parsedTs.year,
    });

    const isDuplicate = existingSet.has(importHash);

    rows.push({
      rowNumber: i + 1,
      rawDate,
      rawTimestamp,
      recorded_at: parsedTs.iso,
      timestampYear: parsedTs.year,
      expense_date: expenseDate ?? rawDate,
      category_name: rawCategory,
      amount,
      notes,
      import_hash: importHash,
      occurrenceIndex,
      isDuplicate,
      ...classification,
      checked: !classification.hasError && !isDuplicate,
    });
  }

  return {
    headers,
    mapping,
    rows,
    parseErrors: parsed.errors || [],
  };
};
