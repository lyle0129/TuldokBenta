import { sql } from "../config/db.js";
import { toErrorResponse } from "../utils/saleItems.js";
import { invalidOrderedIds } from "../utils/reorder.js";
import { recordAudit, diff, ACTIONS } from "../utils/audit.js";
import { normalizeDeleteReason } from "../utils/softDelete.js";
import {
  MAX_LOW_STOCK_THRESHOLD,
  validateBulkLowStockItems,
} from "../utils/lowStockConfig.js";

/**
 * `undefined`/`null` means "leave it alone" (the COALESCE cases below).
 * Anything else has to be a whole number of at least 0 — stock is INT and is
 * guarded by a CHECK (stock >= 0) constraint, so a bad value would otherwise
 * surface as an opaque 500.
 */
const invalidStock = (stock) =>
  stock !== undefined && stock !== null && (!Number.isInteger(Number(stock)) || Number(stock) < 0);

/**
 * Same "undefined means leave it alone" contract as invalidStock.
 *
 * Price was never validated, so a typo of "-15" or "abc" in the admin form was
 * accepted — the latter landing as NaN and blowing up as a 500 inside Postgres.
 */
const invalidPrice = (price) =>
  price !== undefined && price !== null && (!Number.isFinite(Number(price)) || Number(price) < 0);

const invalidCommissionEnabled = (val) =>
  val !== undefined && val !== null && typeof val !== "boolean";

const invalidCommissionAmount = (val) => {
  if (val === undefined || val === null) return false;
  const n = Number(val);
  return !Number.isFinite(n) || n < 0 || n > 99999999.99;
};

const invalidLowStockNotify = (val) =>
  val !== undefined && val !== null && typeof val !== "boolean";

const invalidLowStockThreshold = (val) => {
  if (val === undefined || val === null || val === "") return false;
  const n = Number(val);
  return (
    typeof val === "boolean" ||
    !Number.isInteger(n) ||
    n < 0 ||
    n > MAX_LOW_STOCK_THRESHOLD
  );
};

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** Ordering used everywhere: the admin's custom order, then name for un-numbered rows. */
const selectOrdered = (shopId) =>
  sql`SELECT * FROM inventory WHERE shop_id = ${shopId} AND deleted_at IS NULL ORDER BY sort_order NULLS LAST, item_name ASC`;

const fail = (res, error, context) => {
  const { status, message } = toErrorResponse(error);
  if (status === 500) console.error(context, error);
  return res.status(status).json({ message });
};

// GET /api/inventory
export const getInventory = async (req, res) => {
  try {
    const items = await selectOrdered(req.shopId);
    res.status(200).json(items);
  } catch (error) {
    console.error("Error fetching inventory", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

// POST /api/inventory (create or restock)
export const createOrRestockItem = async (req, res) => {
  try {
    const {
      item_name,
      price,
      stock,
      item_classification,
      commission_enabled,
      commission_amount,
      low_stock_notify,
      low_stock_threshold,
    } = req.body;
    if (!item_name || price === undefined) {
      return res.status(400).json({ message: "Item name and price are required" });
    }
    if (invalidStock(stock)) {
      return res.status(400).json({ message: "Stock must be a whole number of 0 or more" });
    }
    if (invalidPrice(price)) {
      return res.status(400).json({ message: "Price must be a number of 0 or more" });
    }
    if (invalidCommissionEnabled(commission_enabled)) {
      return res.status(400).json({ message: "commission_enabled must be a boolean" });
    }
    if (invalidCommissionAmount(commission_amount)) {
      return res.status(400).json({ message: "Commission amount must be a number of 0 or more" });
    }
    if (invalidLowStockNotify(low_stock_notify)) {
      return res.status(400).json({ message: "low_stock_notify must be a boolean" });
    }
    if (invalidLowStockThreshold(low_stock_threshold)) {
      return res.status(400).json({
        message: `Low-stock threshold must be a whole number between 0 and ${MAX_LOW_STOCK_THRESHOLD}`,
      });
    }

    const commEnabledParam =
      commission_enabled === undefined ? null : commission_enabled;
    const commAmountParam =
      commission_amount === undefined || commission_amount === null
        ? null
        : round2(commission_amount);
    const lowStockNotifyParam =
      low_stock_notify === undefined ? null : low_stock_notify;
    const hasLowStockThreshold = Object.prototype.hasOwnProperty.call(
      req.body,
      "low_stock_threshold"
    );
    const lowStockThresholdParam =
      low_stock_threshold === undefined ||
      low_stock_threshold === null ||
      low_stock_threshold === ""
        ? null
        : Number(low_stock_threshold);

    const existing =
      await sql`SELECT * FROM inventory WHERE shop_id = ${req.shopId} AND item_name = ${item_name} AND deleted_at IS NULL`;
    if (existing.length > 0) {
      const updated = await sql`
        UPDATE inventory
        SET stock = stock + ${stock || 0},
            price = ${price},
            item_classification = COALESCE(${item_classification}, item_classification),
            commission_enabled = COALESCE(${commEnabledParam}, commission_enabled),
            commission_amount = COALESCE(${commAmountParam}, commission_amount),
            low_stock_notify = COALESCE(${lowStockNotifyParam}, low_stock_notify),
            low_stock_threshold = CASE
              WHEN ${hasLowStockThreshold}::boolean THEN ${lowStockThresholdParam}::int
              ELSE low_stock_threshold
            END
        WHERE shop_id = ${req.shopId} AND item_name = ${item_name} AND deleted_at IS NULL
        RETURNING *
      `;
      res.status(200).json(updated[0]);

      // This endpoint is create-or-restock in one, so the branch decides the
      // action. Reaching an existing row means stock was added to it.
      recordAudit(req, {
        action: ACTIONS.inventory.restock,
        entity_type: "inventory",
        entity_id: updated[0].id,
        entity_label: updated[0].item_name,
        changes: diff(existing[0], updated[0], [
          "stock",
          "price",
          "item_classification",
          "commission_enabled",
          "commission_amount",
          "low_stock_notify",
          "low_stock_threshold",
        ]),
      });
      return;
    } else {
      // New items land at the bottom of the custom order rather than at a NULL
      // sort_order, which would float them to the end unpredictably.
      //
      // The subquery is scoped too, or a new shop's first item inherits another
      // shop's ordering and starts at MAX(everyone) + 1 instead of 1.
      const item = await sql`
        INSERT INTO inventory (
          shop_id, item_name, price, stock, item_classification,
          commission_enabled, commission_amount,
          low_stock_notify, low_stock_threshold, sort_order
        )
        VALUES (
          ${req.shopId}, ${item_name}, ${price}, ${stock || 0}, ${item_classification},
          ${commEnabledParam ?? false}, ${commAmountParam ?? 0},
          ${lowStockNotifyParam ?? true}, ${lowStockThresholdParam},
          (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM inventory WHERE shop_id = ${req.shopId} AND deleted_at IS NULL)
        )
        RETURNING *
      `;
      res.status(201).json(item[0]);

      recordAudit(req, {
        action: ACTIONS.inventory.create,
        entity_type: "inventory",
        entity_id: item[0].id,
        entity_label: item[0].item_name,
        changes: {
          item_name: item[0].item_name,
          price: item[0].price,
          stock: item[0].stock,
          item_classification: item[0].item_classification,
          commission_enabled: item[0].commission_enabled,
          commission_amount: item[0].commission_amount,
          low_stock_notify: item[0].low_stock_notify,
          low_stock_threshold: item[0].low_stock_threshold,
        },
      });
      return;
    }
  } catch (error) {
    console.error("Error adding inventory item", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

// PUT /api/inventory/:id
export const updateItem = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      item_name,
      price,
      stock,
      item_classification,
      commission_enabled,
      commission_amount,
      low_stock_notify,
      low_stock_threshold,
    } = req.body;
    if (invalidStock(stock)) {
      return res.status(400).json({ message: "Stock must be a whole number of 0 or more" });
    }
    if (invalidPrice(price)) {
      return res.status(400).json({ message: "Price must be a number of 0 or more" });
    }
    if (invalidCommissionEnabled(commission_enabled)) {
      return res.status(400).json({ message: "commission_enabled must be a boolean" });
    }
    if (invalidCommissionAmount(commission_amount)) {
      return res.status(400).json({ message: "Commission amount must be a number of 0 or more" });
    }
    if (invalidLowStockNotify(low_stock_notify)) {
      return res.status(400).json({ message: "low_stock_notify must be a boolean" });
    }
    if (invalidLowStockThreshold(low_stock_threshold)) {
      return res.status(400).json({
        message: `Low-stock threshold must be a whole number between 0 and ${MAX_LOW_STOCK_THRESHOLD}`,
      });
    }
    const commEnabledParam =
      commission_enabled === undefined ? null : commission_enabled;
    const commAmountParam =
      commission_amount === undefined || commission_amount === null
        ? null
        : round2(commission_amount);
    const lowStockNotifyParam =
      low_stock_notify === undefined ? null : low_stock_notify;
    const hasLowStockThreshold = Object.prototype.hasOwnProperty.call(
      req.body,
      "low_stock_threshold"
    );
    const lowStockThresholdParam =
      low_stock_threshold === undefined ||
      low_stock_threshold === null ||
      low_stock_threshold === ""
        ? null
        : Number(low_stock_threshold);
    // `stock` here is an absolute set, not a delta — this is the admin
    // correction path, so whatever the admin typed wins. Routine restocking
    // goes through restockItem below, which increments instead; sending an
    // absolute value here will clobber any sale that deducted stock in the
    // meantime.
    //
    // KNOWN LIMITATION: renaming `item_name` orphans any open sale holding the
    // old name, because sale items reference inventory by name string with no
    // foreign key. Restocking such a sale will match zero rows.
    //
    // Read first, purely so the audit row can say what the values *were*. Costs
    // a round trip on a manager-only path that runs a few times a day — the
    // till never touches it. Deliberately does not gate the 404 below: the
    // UPDATE's own row count stays the authority, so behaviour is unchanged
    // even if the row disappears between the two statements.
    const [before] =
      await sql`SELECT * FROM inventory WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL`;

    const updated = await sql`
      UPDATE inventory
      SET item_name = COALESCE(${item_name}, item_name),
          price = COALESCE(${price}, price),
          stock = COALESCE(${stock}, stock),
          item_classification = COALESCE(${item_classification}, item_classification),
          commission_enabled = COALESCE(${commEnabledParam}, commission_enabled),
          commission_amount = COALESCE(${commAmountParam}, commission_amount),
          low_stock_notify = COALESCE(${lowStockNotifyParam}, low_stock_notify),
          low_stock_threshold = CASE
            WHEN ${hasLowStockThreshold}::boolean THEN ${lowStockThresholdParam}::int
            ELSE low_stock_threshold
          END
      WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
      RETURNING *
    `;
    if (updated.length === 0) return res.status(404).json({ message: "Item not found" });
    res.status(200).json(updated[0]);

    recordAudit(req, {
      action: ACTIONS.inventory.update,
      entity_type: "inventory",
      entity_id: updated[0].id,
      entity_label: updated[0].item_name,
      changes: diff(before, updated[0], [
        "item_name",
        "price",
        "stock",
        "item_classification",
        "commission_enabled",
        "commission_amount",
        "low_stock_notify",
        "low_stock_threshold",
      ]),
    });
  } catch (error) {
    if (error?.code === "23505") {
      return res.status(409).json({ message: "An item with that name already exists" });
    }
    console.error("Error updating inventory item", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

// POST /api/inventory/:id/restock
/**
 * Adds stock to one item. This is the routine "a delivery arrived" path.
 *
 * The increment is done in SQL (`stock = stock + amount`), never as a
 * read-modify-write, so it cannot lose a deduction made by a sale that
 * completed while the admin had the form open — which is exactly what the
 * absolute `stock` field on updateItem does.
 *
 * Add-only on purpose: taking stock away is a correction, and corrections go
 * through updateItem where the admin sees the resulting absolute number.
 */
export const restockItem = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount } = req.body;

    if (!Number.isInteger(Number(amount)) || Number(amount) < 1) {
      return res.status(400).json({ message: "Amount must be a whole number of at least 1" });
    }

    const updated = await sql`
      UPDATE inventory
      SET stock = stock + ${Number(amount)}
      WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
      RETURNING *
    `;
    if (updated.length === 0) return res.status(404).json({ message: "Item not found" });
    res.status(200).json(updated[0]);

    // The "before" is derived rather than read: the increment happened in SQL,
    // so the row we got back minus the amount we sent IS the stock the update
    // acted on — exact, and without the round trip a SELECT would cost.
    recordAudit(req, {
      action: ACTIONS.inventory.restock,
      entity_type: "inventory",
      entity_id: updated[0].id,
      entity_label: updated[0].item_name,
      changes: {
        before: { stock: Number(updated[0].stock) - Number(amount) },
        after: { stock: Number(updated[0].stock) },
        amount: Number(amount),
      },
    });
  } catch (error) {
    fail(res, error, "Error restocking inventory item");
  }
};

// POST /api/inventory/reorder
/**
 * Renumbers `sort_order` to match the given list of ids, 1..N.
 *
 * Takes the whole list rather than a single swap, which makes it self-healing:
 * every call rewrites the numbering from scratch, so NULL or duplicate
 * sort_order values left by an interrupted write get cleaned up.
 *
 * All the UPDATEs go in one `sql.transaction`, since each neon-http tagged
 * template is otherwise its own auto-committed round trip and a failure halfway
 * would leave the catalog in an order nobody asked for.
 */
export const reorderInventory = async (req, res) => {
  try {
    const { orderedIds } = req.body;

    const problem = invalidOrderedIds(orderedIds);
    if (problem) return res.status(400).json({ message: problem });

    // Queries are passed unawaited on purpose — sql.transaction batches them.
    //
    // Every one of them is scoped: the ids come straight from the client, so
    // without the predicate a caller could renumber — and thereby confirm the
    // existence of — rows in another shop.
    await sql.transaction(
      orderedIds.map(
        (id, index) => sql`
          UPDATE inventory
          SET sort_order = ${index + 1}
          WHERE id = ${Number(id)} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        `
      )
    );

    // Return the resulting list so the client can reconcile its optimistic order.
    const items = await selectOrdered(req.shopId);
    res.status(200).json(items);

    // One event for the whole operation, not one per row. A reorder of forty
    // items is a single thing the admin did, and forty rows would drown every
    // other event in the log for that day.
    recordAudit(req, {
      action: ACTIONS.inventory.reorder,
      entity_type: "inventory",
      entity_label: `${orderedIds.length} items`,
      changes: { orderedIds: orderedIds.map(Number) },
    });
  } catch (error) {
    fail(res, error, "Error reordering inventory");
  }
};

// POST /api/inventory/low-stock (bulk update per-item notification settings)
export const bulkUpdateLowStock = async (req, res) => {
  try {
    const { items, error } = validateBulkLowStockItems(req.body?.items);
    if (error) {
      return res.status(400).json({ message: error });
    }

    await sql.transaction(
      items.map(
        (it) => sql`
          UPDATE inventory
             SET low_stock_notify = ${it.low_stock_notify},
                 low_stock_threshold = ${it.low_stock_threshold}
           WHERE id = ${it.id}
             AND shop_id = ${req.shopId}
             AND deleted_at IS NULL
        `
      )
    );

    const refreshed = await selectOrdered(req.shopId);
    res.status(200).json(refreshed);

    recordAudit(req, {
      action: ACTIONS.inventory.update,
      entity_type: "inventory",
      entity_label: "low-stock-bulk",
      changes: { count: items.length },
    });
  } catch (error) {
    fail(res, error, "Error updating low-stock settings");
  }
};

// DELETE /api/inventory/:id
export const deleteItem = async (req, res) => {
  try {
    const { id } = req.params;
    const deleteReason = normalizeDeleteReason(req.body);
    const deleted = await sql`
      UPDATE inventory
      SET deleted_at = NOW(),
          deleted_by = ${req.user?.id ?? null},
          delete_reason = ${deleteReason}
      WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
      RETURNING *
    `;
    if (deleted.length === 0) return res.status(404).json({ message: "Item not found" });
    res.status(200).json({ message: "Item deleted successfully" });

    recordAudit(req, {
      action: ACTIONS.inventory.delete,
      entity_type: "inventory",
      entity_id: deleted[0].id,
      entity_label: deleted[0].item_name,
      // The whole row, because "how much stock did we remove" is the question
      // this gets asked.
      changes: {
        item_name: deleted[0].item_name,
        price: deleted[0].price,
        stock: deleted[0].stock,
        item_classification: deleted[0].item_classification,
        delete_reason: deleted[0].delete_reason ?? deleteReason,
      },
    });
  } catch (error) {
    fail(res, error, "Error deleting inventory item");
  }
};
