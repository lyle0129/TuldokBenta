// utils/saleDateCorrection.js
// Shared transactional date-correction handler factory used by both:
//   - PATCH /api/admin/sales/:table/:id/dates (super_admin, cross-shop)
//   - PATCH /api/sales/:table/:id/dates       (shop-scoped, sales.correct_dates)

import {
  resolveSaleType,
  planDateCorrection,
  toTimestampText,
} from "./dateCorrection.js";

/**
 * Builds an Express handler for correcting `created_at` / `paid_at` on a sale.
 *
 * @param {object} deps
 * @param {Function} deps.db Neon `sql` tagged template + `.transaction(...)`
 * @param {Function} deps.writeAudit `auditQuery` helper
 * @param {boolean} [deps.shopScoped=false] When true, pins SELECT & UPDATE to `req.shopId`
 * @param {string} [deps.action="sale.date_corrected"] Frozen audit action string
 */
export const makeCorrectSaleDates = ({
  db,
  writeAudit,
  shopScoped = false,
  action = "sale.date_corrected",
}) => async (req, res) => {
  try {
    let shopId = null;
    if (shopScoped) {
      shopId = Number(req.shopId);
      if (!Number.isInteger(shopId) || shopId <= 0) {
        return res.status(400).json({ message: "Shop context is required" });
      }
    }

    // Closed before anything else is built. `:table` never reaches a query as a
    // value — it only ever chooses between the two hand-written branches below.
    const saleType = resolveSaleType(req.params?.table);
    if (!saleType) {
      return res.status(400).json({ message: "Unknown sale type" });
    }

    const id = Number(req.params?.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(404).json({ message: "Sale not found" });
    }

    const [sale] = shopScoped
      ? saleType === "open"
        ? await db`SELECT * FROM open_sales   WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NULL`
        : await db`SELECT * FROM closed_sales WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NULL`
      : saleType === "open"
        ? await db`SELECT * FROM open_sales   WHERE id = ${id} AND deleted_at IS NULL`
        : await db`SELECT * FROM closed_sales WHERE id = ${id} AND deleted_at IS NULL`;

    if (!sale) {
      return res.status(404).json({ message: "Sale not found" });
    }

    const plan = planDateCorrection({ current: sale, patch: req.body ?? {}, saleType });
    if (plan.error) {
      return res.status(plan.error.status).json({ message: plan.error.message });
    }

    const { next, set } = plan;
    const created = set.created_at ?? null;
    const paid = set.paid_at ?? null;

    const update = shopScoped
      ? saleType === "open"
        ? db`
            UPDATE open_sales
               SET created_at = COALESCE(${created}::timestamp, created_at)
             WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NULL
             RETURNING *
          `
        : db`
            UPDATE closed_sales
               SET created_at = COALESCE(${created}::timestamp, created_at),
                   paid_at    = COALESCE(${paid}::timestamp, paid_at)
             WHERE id = ${id} AND shop_id = ${shopId} AND deleted_at IS NULL
             RETURNING *
          `
      : saleType === "open"
        ? db`
            UPDATE open_sales
               SET created_at = COALESCE(${created}::timestamp, created_at)
             WHERE id = ${id} AND deleted_at IS NULL
             RETURNING *
          `
        : db`
            UPDATE closed_sales
               SET created_at = COALESCE(${created}::timestamp, created_at),
                   paid_at    = COALESCE(${paid}::timestamp, paid_at)
             WHERE id = ${id} AND deleted_at IS NULL
             RETURNING *
          `;

    const [rows] = await db.transaction([
      update,
      writeAudit(req, {
        action,
        shop_id: sale.shop_id,
        entity_type: saleType === "open" ? "open_sale" : "closed_sale",
        entity_id: sale.id,
        entity_label: sale.invoice_number,
        changes: {
          before: {
            created_at: toTimestampText(sale.created_at),
            paid_at: toTimestampText(sale.paid_at),
          },
          after: next,
        },
      }),
    ]);

    if (!rows || rows.length === 0) {
      return res.status(404).json({ message: "Sale not found" });
    }

    res.status(200).json(rows[0]);
  } catch (error) {
    console.error("Error correcting sale dates", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};
