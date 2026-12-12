// utils/softDelete.js
// Shared normalization and audit-snapshot helpers for v2 soft deletes (ADR-002).

import { badRequest } from "./saleItems.js";

/** Matches VARCHAR(255) on `delete_reason` across soft-deletable tables. */
export const DELETE_REASON_MAX = 255;

/**
 * Normalizes an optional delete reason from `req.body` (`reason` or fallback
 * `delete_reason`) to trimmed text or `null`. Rejects non-strings and values
 * longer than 255 characters with a 400 error.
 *
 * @param {object | undefined} body
 * @returns {string | null}
 */
export const normalizeDeleteReason = (body) => {
  const raw = body?.reason !== undefined ? body.reason : body?.delete_reason;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw badRequest("Delete reason must be text");
  }
  const trimmed = raw.trim();
  if (trimmed.length > DELETE_REASON_MAX) {
    throw badRequest(
      `Delete reason is too long — ${DELETE_REASON_MAX} characters at most`
    );
  }
  return trimmed || null;
};

/**
 * Strictly parses the closed-sale `restock` flag. Only literal boolean `true`
 * triggers inventory restocking on delete.
 *
 * @param {object | undefined} body
 * @returns {boolean}
 */
export const parseRestockFlag = (body) => body?.restock === true;

/**
 * Computes centavo-rounded total across sale line items.
 *
 * `price` arrives as a string on service lines and a number on item lines, so
 * both go through Number().
 *
 * @param {Array} items
 * @returns {number}
 */
export const computeSaleTotal = (items) => {
  const lines = Array.isArray(items) ? items : [];
  return Number(
    lines
      .reduce(
        (sum, line) => sum + Number(line?.price ?? 0) * (Number(line?.qty) || 0),
        0
      )
      .toFixed(2)
  );
};

/**
 * Builds the `sale.delete` audit `changes` payload with a full `items` snapshot
 * alongside invoice metadata, customer name, delete reason, and restock state.
 *
 * @param {object} sale
 * @param {{ deleteReason?: string | null, restockedOnDelete?: boolean }} [options]
 */
export const buildSaleDeleteAuditChanges = (
  sale,
  { deleteReason = null, restockedOnDelete = false } = {}
) => {
  const items = Array.isArray(sale?.items) ? sale.items : [];
  const changes = {
    invoice_number: sale?.invoice_number ?? null,
    line_count: items.length,
    total: computeSaleTotal(items),
    items,
    customer_name: sale?.customer_name ?? null,
    delete_reason: deleteReason ?? null,
    restocked_on_delete: Boolean(restockedOnDelete),
  };

  if (sale?.paid_using != null) {
    changes.paid_using = sale.paid_using;
  }
  if (sale?.paid_at != null) {
    changes.paid_at = sale.paid_at;
  }

  return changes;
};
