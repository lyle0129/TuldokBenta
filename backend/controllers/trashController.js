// controllers/trashController.js
// Trash listing and transactional restore across soft-deleted shop tables (ADR-002).

import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import { stockDeltas } from "../utils/saleItems.js";
import { computeSaleTotal } from "../utils/softDelete.js";
import { allocateInvoice } from "../utils/invoiceNumber.js";
import {
  parseEntityTypeParam,
  parseTrashIdParam,
  parseTrashQuery,
  normalizeTrashRow,
  findStockShortages,
  formatStockShortageMessage,
  conflictError,
  notFoundError,
  toRestoreErrorResponse,
} from "../utils/trash.js";

const querySingleTypeTrash = async (sql, shopId, type, limit, offset) => {
  switch (type) {
    case "open_sales": {
      const [countRow] = await sql`
        SELECT COUNT(*)::int AS total
        FROM open_sales
        WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
      const rows = await sql`
        SELECT
          'open_sales'::text AS entity_type,
          t.id,
          t.deleted_at,
          t.deleted_by,
          u.username AS deleted_by_username,
          t.delete_reason,
          jsonb_build_object(
            'invoice_number', t.invoice_number,
            'items', t.items,
            'customer_name', t.customer_name,
            'created_at', t.created_at
          ) AS row_data
        FROM open_sales t
        LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
        ORDER BY t.deleted_at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      return { total: countRow?.total ?? 0, rows };
    }
    case "closed_sales": {
      const [countRow] = await sql`
        SELECT COUNT(*)::int AS total
        FROM closed_sales
        WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
      const rows = await sql`
        SELECT
          'closed_sales'::text AS entity_type,
          t.id,
          t.deleted_at,
          t.deleted_by,
          u.username AS deleted_by_username,
          t.delete_reason,
          jsonb_build_object(
            'invoice_number', t.invoice_number,
            'items', t.items,
            'customer_name', t.customer_name,
            'paid_using', t.paid_using,
            'paid_at', t.paid_at,
            'created_at', t.created_at,
            'restocked_on_delete', t.restocked_on_delete
          ) AS row_data
        FROM closed_sales t
        LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
        ORDER BY t.deleted_at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      return { total: countRow?.total ?? 0, rows };
    }
    case "inventory": {
      const [countRow] = await sql`
        SELECT COUNT(*)::int AS total
        FROM inventory
        WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
      const rows = await sql`
        SELECT
          'inventory'::text AS entity_type,
          t.id,
          t.deleted_at,
          t.deleted_by,
          u.username AS deleted_by_username,
          t.delete_reason,
          jsonb_build_object(
            'item_name', t.item_name,
            'price', t.price,
            'stock', t.stock,
            'item_classification', t.item_classification
          ) AS row_data
        FROM inventory t
        LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
        ORDER BY t.deleted_at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      return { total: countRow?.total ?? 0, rows };
    }
    case "services": {
      const [countRow] = await sql`
        SELECT COUNT(*)::int AS total
        FROM services
        WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
      const rows = await sql`
        SELECT
          'services'::text AS entity_type,
          t.id,
          t.deleted_at,
          t.deleted_by,
          u.username AS deleted_by_username,
          t.delete_reason,
          jsonb_build_object(
            'service_name', t.service_name,
            'price', t.price,
            'freebies', t.freebies
          ) AS row_data
        FROM services t
        LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
        ORDER BY t.deleted_at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      return { total: countRow?.total ?? 0, rows };
    }
    case "payment_methods": {
      const [countRow] = await sql`
        SELECT COUNT(*)::int AS total
        FROM payment_methods
        WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
      const rows = await sql`
        SELECT
          'payment_methods'::text AS entity_type,
          t.id,
          t.deleted_at,
          t.deleted_by,
          u.username AS deleted_by_username,
          t.delete_reason,
          jsonb_build_object(
            'code', t.code,
            'label', t.label,
            'icon', t.icon,
            'is_active', t.is_active
          ) AS row_data
        FROM payment_methods t
        LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
        ORDER BY t.deleted_at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      return { total: countRow?.total ?? 0, rows };
    }
    case "expenses": {
      const [countRow] = await sql`
        SELECT COUNT(*)::int AS total
        FROM expenses
        WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
      const rows = await sql`
        SELECT
          'expenses'::text AS entity_type,
          t.id,
          t.deleted_at,
          t.deleted_by,
          u.username AS deleted_by_username,
          t.delete_reason,
          jsonb_build_object(
            'expense_date', TO_CHAR(t.expense_date, 'YYYY-MM-DD'),
            'category_id', t.category_id,
            'category_name', t.category_name,
            'amount', t.amount,
            'notes', t.notes,
            'is_adjustment', t.is_adjustment,
            'source', t.source
          ) AS row_data
        FROM expenses t
        LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
        ORDER BY t.deleted_at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      return { total: countRow?.total ?? 0, rows };
    }
    case "expense_categories": {
      const [countRow] = await sql`
        SELECT COUNT(*)::int AS total
        FROM expense_categories
        WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
      const rows = await sql`
        SELECT
          'expense_categories'::text AS entity_type,
          t.id,
          t.deleted_at,
          t.deleted_by,
          u.username AS deleted_by_username,
          t.delete_reason,
          jsonb_build_object(
            'code', t.code,
            'name', t.name,
            'is_active', t.is_active
          ) AS row_data
        FROM expense_categories t
        LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
        ORDER BY t.deleted_at DESC, t.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      return { total: countRow?.total ?? 0, rows };
    }
  }
};

const queryAllTrash = async (sql, shopId, limit, offset) => {
  const [countRow] = await sql`
    SELECT (
      (SELECT COUNT(*)::int FROM open_sales WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL) +
      (SELECT COUNT(*)::int FROM closed_sales WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL) +
      (SELECT COUNT(*)::int FROM inventory WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL) +
      (SELECT COUNT(*)::int FROM services WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL) +
      (SELECT COUNT(*)::int FROM payment_methods WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL) +
      (SELECT COUNT(*)::int FROM expenses WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL) +
      (SELECT COUNT(*)::int FROM expense_categories WHERE shop_id = ${shopId} AND deleted_at IS NOT NULL)
    ) AS total
  `;

  const rows = await sql`
    SELECT *
    FROM (
      SELECT
        'open_sales'::text AS entity_type,
        t.id,
        t.deleted_at,
        t.deleted_by,
        u.username AS deleted_by_username,
        t.delete_reason,
        jsonb_build_object(
          'invoice_number', t.invoice_number,
          'items', t.items,
          'customer_name', t.customer_name,
          'created_at', t.created_at
        ) AS row_data
      FROM open_sales t
      LEFT JOIN users u ON u.id = t.deleted_by
      WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL

      UNION ALL

      SELECT
        'closed_sales'::text AS entity_type,
        t.id,
        t.deleted_at,
        t.deleted_by,
        u.username AS deleted_by_username,
        t.delete_reason,
        jsonb_build_object(
          'invoice_number', t.invoice_number,
          'items', t.items,
          'customer_name', t.customer_name,
          'paid_using', t.paid_using,
          'paid_at', t.paid_at,
          'created_at', t.created_at,
          'restocked_on_delete', t.restocked_on_delete
        ) AS row_data
      FROM closed_sales t
      LEFT JOIN users u ON u.id = t.deleted_by
      WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL

      UNION ALL

      SELECT
        'inventory'::text AS entity_type,
        t.id,
        t.deleted_at,
        t.deleted_by,
        u.username AS deleted_by_username,
        t.delete_reason,
        jsonb_build_object(
          'item_name', t.item_name,
          'price', t.price,
          'stock', t.stock,
          'item_classification', t.item_classification
        ) AS row_data
      FROM inventory t
      LEFT JOIN users u ON u.id = t.deleted_by
      WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL

      UNION ALL

      SELECT
        'services'::text AS entity_type,
        t.id,
        t.deleted_at,
        t.deleted_by,
        u.username AS deleted_by_username,
        t.delete_reason,
        jsonb_build_object(
          'service_name', t.service_name,
          'price', t.price,
          'freebies', t.freebies
        ) AS row_data
      FROM services t
      LEFT JOIN users u ON u.id = t.deleted_by
      WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL

      UNION ALL

      SELECT
        'payment_methods'::text AS entity_type,
        t.id,
        t.deleted_at,
        t.deleted_by,
        u.username AS deleted_by_username,
        t.delete_reason,
        jsonb_build_object(
          'code', t.code,
          'label', t.label,
          'icon', t.icon,
          'is_active', t.is_active
        ) AS row_data
      FROM payment_methods t
      LEFT JOIN users u ON u.id = t.deleted_by
      WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL

      UNION ALL

      SELECT
        'expenses'::text AS entity_type,
        t.id,
        t.deleted_at,
        t.deleted_by,
        u.username AS deleted_by_username,
        t.delete_reason,
        jsonb_build_object(
          'expense_date', TO_CHAR(t.expense_date, 'YYYY-MM-DD'),
          'category_id', t.category_id,
          'category_name', t.category_name,
          'amount', t.amount,
          'notes', t.notes,
          'is_adjustment', t.is_adjustment,
          'source', t.source
        ) AS row_data
      FROM expenses t
      LEFT JOIN users u ON u.id = t.deleted_by
      WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL

      UNION ALL

      SELECT
        'expense_categories'::text AS entity_type,
        t.id,
        t.deleted_at,
        t.deleted_by,
        u.username AS deleted_by_username,
        t.delete_reason,
        jsonb_build_object(
          'code', t.code,
          'name', t.name,
          'is_active', t.is_active
        ) AS row_data
      FROM expense_categories t
      LEFT JOIN users u ON u.id = t.deleted_by
      WHERE t.shop_id = ${shopId} AND t.deleted_at IS NOT NULL
    ) combined
    ORDER BY deleted_at DESC, id DESC
    LIMIT ${limit} OFFSET ${offset}
  `;

  return { total: countRow?.total ?? 0, rows };
};

const fetchDeletedRow = async (sql, entityType, id, shopId) => {
  switch (entityType) {
    case "open_sales":
      return sql`
        SELECT * FROM open_sales
        WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
    case "closed_sales":
      return sql`
        SELECT * FROM closed_sales
        WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
    case "inventory":
      return sql`
        SELECT * FROM inventory
        WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
    case "services":
      return sql`
        SELECT * FROM services
        WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
    case "payment_methods":
      return sql`
        SELECT * FROM payment_methods
        WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
    case "expenses":
      return sql`
        SELECT
          id,
          shop_id,
          TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
          recorded_at,
          category_id,
          category_name,
          amount,
          notes,
          is_adjustment,
          source,
          import_hash,
          created_by,
          created_at,
          updated_at,
          deleted_at,
          deleted_by,
          delete_reason
        FROM expenses
        WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
    case "expense_categories":
      return sql`
        SELECT * FROM expense_categories
        WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NOT NULL
      `;
  }
};

const assertNoRestoreConflict = async (sql, entityType, shopId, row) => {
  switch (entityType) {
    case "open_sales":
    case "closed_sales":
      // Deleted sales keep their original invoice_number in Trash while freeing it
      // for new active sales; restoring always allocates the shop's next free number.
      return;
    case "inventory": {
      const conflicts = await sql`
        SELECT 1 FROM inventory
        WHERE shop_id = ${shopId}
          AND item_name = ${row.item_name}
          AND deleted_at IS NULL
        LIMIT 1
      `;
      if (conflicts.length > 0) {
        throw conflictError(
          `Cannot restore inventory item: "${row.item_name}" already exists.`
        );
      }
      return;
    }
    case "services": {
      const conflicts = await sql`
        SELECT 1 FROM services
        WHERE shop_id = ${shopId}
          AND service_name = ${row.service_name}
          AND deleted_at IS NULL
        LIMIT 1
      `;
      if (conflicts.length > 0) {
        throw conflictError(
          `Cannot restore service: "${row.service_name}" already exists.`
        );
      }
      return;
    }
    case "payment_methods": {
      const conflicts = await sql`
        SELECT 1 FROM payment_methods
        WHERE shop_id = ${shopId}
          AND code = ${row.code}
          AND deleted_at IS NULL
        LIMIT 1
      `;
      if (conflicts.length > 0) {
        throw conflictError(
          `Cannot restore payment method: code "${row.code}" already exists.`
        );
      }
      return;
    }
    case "expense_categories": {
      const conflicts = await sql`
        SELECT 1 FROM expense_categories
        WHERE shop_id = ${shopId}
          AND code = ${row.code}
          AND deleted_at IS NULL
        LIMIT 1
      `;
      if (conflicts.length > 0) {
        throw conflictError(
          `Cannot restore expense category: code "${row.code}" already exists.`
        );
      }
      return;
    }
    case "expenses": {
      if (row.import_hash) {
        const conflicts = await sql`
          SELECT 1 FROM expenses
          WHERE shop_id = ${shopId}
            AND import_hash = ${row.import_hash}
            AND deleted_at IS NULL
          LIMIT 1
        `;
        if (conflicts.length > 0) {
          throw conflictError(
            "Cannot restore expense: an active imported expense with the same import hash already exists."
          );
        }
      }
      return;
    }
  }
};

const buildSaleStockQueries = async (sql, shopId, items) => {
  const deltas = stockDeltas([], items);
  if (deltas.size === 0) return { deltas, stockQueries: [] };

  const stockRows = await sql`
    SELECT item_name, stock
    FROM inventory
    WHERE shop_id = ${shopId}
      AND item_name = ANY(${[...deltas.keys()]})
      AND deleted_at IS NULL
  `;
  const shortages = findStockShortages(deltas, stockRows);
  if (shortages.length > 0) {
    throw conflictError(formatStockShortageMessage(shortages), { shortages });
  }

  const stockQueries = [...deltas].map(
    ([name, delta]) => sql`
      UPDATE inventory
      SET stock = stock + ${delta}
      WHERE shop_id = ${shopId}
        AND item_name = ${name}
        AND deleted_at IS NULL
    `
  );
  return { deltas, stockQueries };
};

/**
 * Builds Trash route handlers around injected `sql` and `auditQuery` dependencies
 * so controllers can be unit-tested without a live database.
 */
export const makeTrashHandlers = (sql, auditQuery) => {
  // GET /api/trash
  const getTrash = async (req, res) => {
    try {
      const { type, limit, offset } = parseTrashQuery(req.query);
      const { total, rows } =
        type === "all"
          ? await queryAllTrash(sql, req.shopId, limit, offset)
          : await querySingleTypeTrash(sql, req.shopId, type, limit, offset);

      res.status(200).json({
        items: rows.map(normalizeTrashRow),
        total: Number(total) || 0,
        limit,
        offset,
      });
    } catch (error) {
      const { status, body } = toRestoreErrorResponse(error);
      if (status === 500) console.error("Error fetching trash", error);
      res.status(status).json(body);
    }
  };

  // POST /api/trash/:entityType/:id/restore
  const restoreTrashItem = async (req, res) => {
    try {
      const entityType = parseEntityTypeParam(req.params.entityType);
      const id = parseTrashIdParam(req.params.id);
      if (!id) {
        throw notFoundError("Deleted item not found");
      }

      const existingRows = await fetchDeletedRow(sql, entityType, id, req.shopId);
      const row = existingRows?.[0];
      if (!row) {
        throw notFoundError("Deleted item not found");
      }

      await assertNoRestoreConflict(sql, entityType, req.shopId, row);

      const isSaleEntity =
        entityType === "open_sales" || entityType === "closed_sales";
      const previousInvoiceNumber = isSaleEntity ? row.invoice_number : null;
      const MAX_RESTORE_ATTEMPTS = 3;

      let saleDeltas = new Map();
      const shouldRedeductClosed =
        entityType === "closed_sales" && row.restocked_on_delete === true;

      if (entityType === "open_sales" || shouldRedeductClosed) {
        const items = Array.isArray(row.items) ? row.items : [];
        const deltas = stockDeltas([], items);
        if (deltas.size > 0) {
          const stockRows = await sql`
            SELECT item_name, stock
            FROM inventory
            WHERE shop_id = ${req.shopId}
              AND item_name = ANY(${[...deltas.keys()]})
              AND deleted_at IS NULL
          `;
          const shortages = findStockShortages(deltas, stockRows);
          if (shortages.length > 0) {
            throw conflictError(formatStockShortageMessage(shortages), {
              shortages,
            });
          }
          saleDeltas = deltas;
        }
      }

      let allocated = null;
      let txQueries;
      let results;

      for (
        let attempt = 0;
        attempt < (isSaleEntity ? MAX_RESTORE_ATTEMPTS : 1);
        attempt += 1
      ) {
        if (isSaleEntity) {
          allocated = await allocateInvoice(sql, req.shopId);
        }

        const stockUpdateQueries =
          saleDeltas.size > 0
            ? [...saleDeltas].map(
                ([name, delta]) => sql`
                  UPDATE inventory
                  SET stock = stock + ${delta}
                  WHERE shop_id = ${req.shopId}
                    AND item_name = ${name}
                    AND deleted_at IS NULL
                `
              )
            : [];

        switch (entityType) {
          case "open_sales": {
            const items = Array.isArray(row.items) ? row.items : [];
            txQueries = [
              ...stockUpdateQueries,
              sql`
                UPDATE open_sales
                SET invoice_number = ${allocated.invoice},
                    invoice_seq = ${allocated.seq},
                    deleted_at = NULL,
                    deleted_by = NULL,
                    delete_reason = NULL
                WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NOT NULL
                RETURNING *
              `,
              auditQuery(req, {
                action: ACTIONS.sale.restore,
                entity_type: "open_sale",
                entity_id: row.id,
                entity_label: allocated.invoice,
                changes: {
                  previous_invoice_number: previousInvoiceNumber,
                  invoice_number: allocated.invoice,
                  customer_name: row.customer_name ?? null,
                  total: computeSaleTotal(items),
                  line_count: items.length,
                  previous_delete_reason: row.delete_reason ?? null,
                  inventory_rededucted: saleDeltas.size > 0,
                },
              }),
            ];
            break;
          }
          case "closed_sales": {
            const items = Array.isArray(row.items) ? row.items : [];
            txQueries = [
              ...stockUpdateQueries,
              sql`
                UPDATE closed_sales
                SET invoice_number = ${allocated.invoice},
                    invoice_seq = ${allocated.seq},
                    deleted_at = NULL,
                    deleted_by = NULL,
                    delete_reason = NULL,
                    restocked_on_delete = FALSE
                WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NOT NULL
                RETURNING *
              `,
              auditQuery(req, {
                action: ACTIONS.sale.restore,
                entity_type: "closed_sale",
                entity_id: row.id,
                entity_label: allocated.invoice,
                changes: {
                  previous_invoice_number: previousInvoiceNumber,
                  invoice_number: allocated.invoice,
                  customer_name: row.customer_name ?? null,
                  total: computeSaleTotal(items),
                  line_count: items.length,
                  previous_delete_reason: row.delete_reason ?? null,
                  was_restocked_on_delete: shouldRedeductClosed,
                  inventory_rededucted: shouldRedeductClosed && saleDeltas.size > 0,
                },
              }),
            ];
            break;
          }
          case "inventory": {
            txQueries = [
              sql`
                UPDATE inventory
                SET deleted_at = NULL,
                    deleted_by = NULL,
                    delete_reason = NULL
                WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NOT NULL
                RETURNING *
              `,
              auditQuery(req, {
                action: ACTIONS.inventory.restore,
                entity_type: "inventory",
                entity_id: row.id,
                entity_label: row.item_name,
                changes: {
                  item_name: row.item_name,
                  price: Number(row.price),
                  stock: Number(row.stock),
                  item_classification: row.item_classification ?? null,
                  previous_delete_reason: row.delete_reason ?? null,
                },
              }),
            ];
            break;
          }
          case "services": {
            txQueries = [
              sql`
                UPDATE services
                SET deleted_at = NULL,
                    deleted_by = NULL,
                    delete_reason = NULL
                WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NOT NULL
                RETURNING *
              `,
              auditQuery(req, {
                action: ACTIONS.service.restore,
                entity_type: "service",
                entity_id: row.id,
                entity_label: row.service_name,
                changes: {
                  service_name: row.service_name,
                  price: Number(row.price),
                  freebies: Array.isArray(row.freebies) ? row.freebies : [],
                  previous_delete_reason: row.delete_reason ?? null,
                },
              }),
            ];
            break;
          }
          case "payment_methods": {
            txQueries = [
              sql`
                UPDATE payment_methods
                SET deleted_at = NULL,
                    deleted_by = NULL,
                    delete_reason = NULL
                WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NOT NULL
                RETURNING *
              `,
              auditQuery(req, {
                action: ACTIONS.paymentMethod.restore,
                entity_type: "payment_method",
                entity_id: row.id,
                entity_label: row.code,
                changes: {
                  code: row.code,
                  label: row.label,
                  icon: row.icon ?? null,
                  is_active: Boolean(row.is_active),
                  previous_delete_reason: row.delete_reason ?? null,
                },
              }),
            ];
            break;
          }
          case "expenses": {
            txQueries = [
              sql`
                UPDATE expenses
                SET deleted_at = NULL,
                    deleted_by = NULL,
                    delete_reason = NULL
                WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NOT NULL
                RETURNING
                  id,
                  shop_id,
                  TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
                  recorded_at,
                  category_id,
                  category_name,
                  amount,
                  notes,
                  is_adjustment,
                  source,
                  import_hash,
                  created_by,
                  created_at,
                  updated_at,
                  deleted_at
              `,
              auditQuery(req, {
                action: ACTIONS.expense.restore,
                entity_type: "expense",
                entity_id: row.id,
                entity_label: `${row.category_name} (₱${Number(row.amount).toFixed(2)})`,
                changes: {
                  expense_date: row.expense_date,
                  category_id: row.category_id ?? null,
                  category_name: row.category_name,
                  amount: Number(row.amount),
                  notes: row.notes ?? null,
                  is_adjustment: Boolean(row.is_adjustment),
                  source: row.source,
                  previous_delete_reason: row.delete_reason ?? null,
                },
              }),
            ];
            break;
          }
          case "expense_categories": {
            txQueries = [
              sql`
                UPDATE expense_categories
                SET deleted_at = NULL,
                    deleted_by = NULL,
                    delete_reason = NULL
                WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NOT NULL
                RETURNING *
              `,
              auditQuery(req, {
                action: ACTIONS.expenseCategory.restore,
                entity_type: "expense_category",
                entity_id: row.id,
                entity_label: row.code,
                changes: {
                  code: row.code,
                  name: row.name,
                  is_active: Boolean(row.is_active),
                  previous_delete_reason: row.delete_reason ?? null,
                },
              }),
            ];
            break;
          }
        }

        try {
          results = await sql.transaction(txQueries);
          break;
        } catch (err) {
          if (
            isSaleEntity &&
            err?.code === "23505" &&
            attempt < MAX_RESTORE_ATTEMPTS - 1
          ) {
            continue;
          }
          throw err;
        }
      }

      // The restore UPDATE ... RETURNING * sits immediately before auditQuery.
      const restoredRows = results?.[txQueries.length - 2] ?? [];
      const restored = restoredRows[0];
      if (!restored) {
        throw conflictError("Item was already restored or modified concurrently.");
      }

      res.status(200).json({
        message: "Restored successfully",
        entity_type: entityType,
        id: Number(restored.id),
        ...(isSaleEntity
          ? {
              previous_invoice_number: previousInvoiceNumber,
              invoice_number: restored.invoice_number ?? allocated.invoice,
            }
          : {}),
        item: restored,
      });
    } catch (error) {
      const { status, body } = toRestoreErrorResponse(error);
      if (status === 500) console.error("Error restoring trash item", error);
      res.status(status).json(body);
    }
  };

  return { getTrash, restoreTrashItem };
};

export const { getTrash, restoreTrashItem } = makeTrashHandlers(
  defaultSql,
  defaultAuditQuery
);
