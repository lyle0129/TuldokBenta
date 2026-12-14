// utils/trash.js
// Pure helpers for Trash listing, pagination, row normalization, and
// restore conflict / stock-shortage checks (ADR-002).

import { badRequest } from "./saleItems.js";
import { computeSaleTotal } from "./softDelete.js";

/** Canonical soft-delete entity types supported by /api/trash. */
export const TRASH_ENTITY_TYPES = Object.freeze([
  "open_sales",
  "closed_sales",
  "inventory",
  "services",
  "payment_methods",
  "expenses",
  "expense_categories",
]);

/** Accepted `GET /api/trash?type=...` values mapped to canonical entity types. */
const TRASH_TYPE_ALIASES = Object.freeze({
  open_sales: "open_sales",
  open_sale: "open_sales",
  closed_sales: "closed_sales",
  closed_sale: "closed_sales",
  inventory: "inventory",
  services: "services",
  service: "services",
  payment_methods: "payment_methods",
  payment_method: "payment_methods",
  expenses: "expenses",
  expense: "expenses",
  expense_categories: "expense_categories",
  expense_category: "expense_categories",
});

export const DEFAULT_TRASH_LIMIT = 50;
export const MAX_TRASH_LIMIT = 100;

const formatMoney = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(2) : "0.00";
};

/**
 * Validates `:entityType` on restore routes against the strict allowlist.
 * Throws a 400 error on any unknown value.
 */
export const parseEntityTypeParam = (raw) => {
  if (typeof raw !== "string") {
    throw badRequest("Unknown trash entity type");
  }
  const trimmed = raw.trim();
  if (!TRASH_ENTITY_TYPES.includes(trimmed)) {
    throw badRequest(`Unknown trash entity type: ${trimmed || "(empty)"}`);
  }
  return trimmed;
};

/**
 * Parses a positive integer `:id` route param, or returns `null` when invalid
 * so the controller can answer 404.
 */
export const parseTrashIdParam = (raw) => {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

const parseStrictNonNegInt = (raw, fieldName, { min = 0 } = {}) => {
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
 * Parses and validates `GET /api/trash` query parameters (`type`, `limit`, `offset`).
 */
export const parseTrashQuery = (query = {}) => {
  const rawType = query?.type;
  let type = "all";
  if (rawType !== undefined && rawType !== null && String(rawType).trim() !== "") {
    const key = String(rawType).trim();
    if (key === "all") {
      type = "all";
    } else if (Object.hasOwn(TRASH_TYPE_ALIASES, key)) {
      type = TRASH_TYPE_ALIASES[key];
    } else {
      throw badRequest(`Invalid trash type filter: ${key}`);
    }
  }

  const rawLimit = query?.limit;
  const limit =
    rawLimit === undefined || rawLimit === null || String(rawLimit).trim() === ""
      ? DEFAULT_TRASH_LIMIT
      : Math.min(parseStrictNonNegInt(rawLimit, "limit", { min: 1 }), MAX_TRASH_LIMIT);

  const rawOffset = query?.offset;
  const offset =
    rawOffset === undefined || rawOffset === null || String(rawOffset).trim() === ""
      ? 0
      : parseStrictNonNegInt(rawOffset, "offset", { min: 0 });

  return { type, limit, offset };
};

/**
 * Normalizes a database row from any soft-deleted table into the unified
 * Trash API item shape.
 */
export const normalizeTrashRow = (row) => {
  const entityType = parseEntityTypeParam(row?.entity_type);
  const data = row?.row_data && typeof row.row_data === "object" ? row.row_data : row;

  let label;
  let summary;
  let metadata;

  switch (entityType) {
    case "open_sales": {
      const items = Array.isArray(data.items) ? data.items : [];
      const total = computeSaleTotal(items);
      const customerName = data.customer_name ?? null;
      label = data.invoice_number ?? "Open Sale";
      summary = `${items.length} ${items.length === 1 ? "item" : "items"} · ₱${formatMoney(total)}${
        customerName ? ` · ${customerName}` : ""
      }`;
      metadata = {
        items,
        customer_name: customerName,
        total,
        created_at: data.created_at ?? null,
      };
      break;
    }
    case "closed_sales": {
      const items = Array.isArray(data.items) ? data.items : [];
      const total = computeSaleTotal(items);
      const customerName = data.customer_name ?? null;
      const paidUsing = data.paid_using ?? null;
      const restockedOnDelete = Boolean(data.restocked_on_delete);
      label = data.invoice_number ?? "Closed Sale";
      summary = `${items.length} ${items.length === 1 ? "item" : "items"} · ₱${formatMoney(total)}${
        paidUsing ? ` · ${paidUsing}` : ""
      }${customerName ? ` · ${customerName}` : ""}${restockedOnDelete ? " · Restocked" : ""}`;
      metadata = {
        items,
        customer_name: customerName,
        total,
        paid_using: paidUsing,
        paid_at: data.paid_at ?? null,
        created_at: data.created_at ?? null,
        restocked_on_delete: restockedOnDelete,
      };
      break;
    }
    case "inventory": {
      const price = Number(data.price ?? 0);
      const stock = Number(data.stock ?? 0);
      const classification = data.item_classification ?? null;
      label = data.item_name ?? "Inventory Item";
      summary = `₱${formatMoney(price)} · Stock: ${stock}${
        classification ? ` · ${classification}` : ""
      }`;
      metadata = {
        price,
        stock,
        item_classification: classification,
      };
      break;
    }
    case "services": {
      const price = Number(data.price ?? 0);
      const freebies = Array.isArray(data.freebies) ? data.freebies : [];
      label = data.service_name ?? "Service";
      summary = `₱${formatMoney(price)} · ${freebies.length} ${
        freebies.length === 1 ? "freebie" : "freebies"
      }`;
      metadata = {
        price,
        freebies,
      };
      break;
    }
    case "payment_methods": {
      const code = data.code ?? "";
      const rawLabel = data.label ?? code;
      const icon = data.icon ?? null;
      const isActive = Boolean(data.is_active);
      label = code ? `${rawLabel} (${code})` : rawLabel;
      summary = `Code: ${code || "—"} · ${isActive ? "Active" : "Inactive"}`;
      metadata = {
        code,
        label: rawLabel,
        icon,
        is_active: isActive,
      };
      break;
    }
    case "expenses": {
      const amount = Number(data.amount ?? 0);
      const categoryName = data.category_name ?? "Expense";
      const expenseDate = data.expense_date ?? null;
      const isAdjustment = Boolean(data.is_adjustment);
      const source = data.source ?? "manual";
      const notes = data.notes ?? null;
      const signedAmount = `${amount < 0 ? "-" : ""}₱${formatMoney(Math.abs(amount))}`;
      label = expenseDate ? `${categoryName} (${expenseDate})` : categoryName;
      summary = `${signedAmount}${isAdjustment ? " · Adjustment" : ""}${
        notes ? ` · ${notes}` : ""
      }`;
      metadata = {
        expense_date: expenseDate,
        category_id:
          data.category_id === undefined || data.category_id === null
            ? null
            : Number(data.category_id),
        category_name: categoryName,
        amount,
        notes,
        is_adjustment: isAdjustment,
        source,
      };
      break;
    }
    case "expense_categories": {
      const code = data.code ?? "";
      const name = data.name ?? code;
      const isActive = Boolean(data.is_active);
      label = code ? `${name} (${code})` : name;
      summary = `Code: ${code || "—"} · ${isActive ? "Active" : "Inactive"}`;
      metadata = {
        code,
        name,
        is_active: isActive,
      };
      break;
    }
  }

  return {
    entity_type: entityType,
    id: Number(row.id),
    label,
    summary,
    deleted_at: row.deleted_at ?? null,
    deleted_by:
      row.deleted_by === undefined || row.deleted_by === null
        ? null
        : Number(row.deleted_by),
    deleted_by_username: row.deleted_by_username ?? null,
    delete_reason: row.delete_reason ?? null,
    metadata,
  };
};

/**
 * Computes any active-inventory shortages for negative stock deltas (used when
 * restoring an open sale or a restocked closed sale).
 *
 * @param {Map<string, number>} deltas negative values represent stock to deduct
 * @param {Array<{ item_name: string, stock: number }>} stockRows active inventory rows
 */
export const findStockShortages = (deltas, stockRows = []) => {
  const stockByName = new Map(
    stockRows.map((row) => [row.item_name, Number(row.stock)])
  );
  const shortages = [];

  for (const [name, delta] of deltas) {
    if (delta >= 0) continue;
    const needed = -delta;
    if (!stockByName.has(name)) {
      shortages.push({
        item_name: name,
        needed,
        available: 0,
        reason: "not_found",
      });
      continue;
    }
    const available = stockByName.get(name);
    if (available < needed) {
      shortages.push({
        item_name: name,
        needed,
        available,
        reason: "insufficient_stock",
      });
    }
  }

  return shortages;
};

/** Formats a clear 409 error message describing one or more stock shortages. */
export const formatStockShortageMessage = (shortages) => {
  if (!Array.isArray(shortages) || shortages.length === 0) {
    return "Cannot restore sale due to insufficient inventory stock.";
  }

  const parts = shortages.map((s) =>
    s.reason === "not_found"
      ? `"${s.item_name}" is missing or deleted (need ${s.needed})`
      : `"${s.item_name}" has ${s.available} in stock (need ${s.needed})`
  );

  return `Cannot restore sale: ${parts.join("; ")}.`;
};

export const conflictError = (message, details = undefined) => {
  const error = new Error(message);
  error.status = 409;
  if (details !== undefined) error.details = details;
  return error;
};

export const notFoundError = (message = "Deleted item not found") => {
  const error = new Error(message);
  error.status = 404;
  return error;
};

/**
 * Maps thrown errors in Trash endpoints into `{ status, body }` response payloads.
 * Both `23514` (inventory_stock_non_negative) and `23505` (unique_violation) map to 409.
 */
export const toRestoreErrorResponse = (error) => {
  if (error?.status === 400 || error?.status === 404 || error?.status === 409) {
    const body = { message: error.message };
    if (error.details && typeof error.details === "object") {
      Object.assign(body, error.details);
    }
    return { status: error.status, body };
  }
  if (error?.code === "23514") {
    return {
      status: 409,
      body: {
        message:
          "Cannot restore sale: not enough stock — inventory changed while restoring. Please reload and try again.",
      },
    };
  }
  if (error?.code === "23505") {
    return {
      status: 409,
      body: {
        message:
          "Cannot restore item: an active record with the same unique key already exists.",
      },
    };
  }
  return {
    status: 500,
    body: { message: "Internal Server Error" },
  };
};
