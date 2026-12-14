import { sql as defaultSql } from "../config/db.js";
import { invalidOrderedIds } from "../utils/reorder.js";
import { recordAudit as defaultRecordAudit, diff, ACTIONS } from "../utils/audit.js";
import { toErrorResponse } from "../utils/saleItems.js";
import { normalizeDeleteReason } from "../utils/softDelete.js";
import { validateFoldCount } from "../utils/workforce.js";

/**
 * Factory for service catalog route handlers; supports dependency injection in tests.
 */
export function makeServiceHandlers({
  sql = defaultSql,
  recordAudit = defaultRecordAudit,
} = {}) {
  /** Ordering used everywhere: the admin's custom order, then name for un-numbered rows. */
  const selectOrdered = (shopId) =>
    sql`SELECT * FROM services WHERE shop_id = ${shopId} AND deleted_at IS NULL ORDER BY sort_order NULLS LAST, service_name ASC`;

  const getServices = async (req, res) => {
    try {
      const services = await selectOrdered(req.shopId);
      res.status(200).json(services);
    } catch (error) {
      console.error("Error fetching services", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const createService = async (req, res) => {
    try {
      const { service_name, price, freebies, fold_count } = req.body;
      if (!service_name || price === undefined) {
        return res.status(400).json({ message: "Service name and price are required" });
      }

      let foldCount = 0;
      if (fold_count !== undefined) {
        const checked = validateFoldCount(fold_count);
        if (!checked.ok) {
          return res.status(400).json({ message: checked.message });
        }
        foldCount = checked.value;
      }

      // New services land at the bottom of the custom order rather than at a NULL
      // sort_order, which would float them to the end unpredictably.
      //
      // The subquery is scoped too, or a new shop's first service inherits another
      // shop's ordering and starts at MAX(everyone) + 1 instead of 1.
      const service = await sql`
        INSERT INTO services (shop_id, service_name, price, freebies, fold_count, sort_order)
        VALUES (
          ${req.shopId}, ${service_name}, ${price}, ${JSON.stringify(freebies || [])}, ${foldCount},
          (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM services WHERE shop_id = ${req.shopId} AND deleted_at IS NULL)
        )
        RETURNING *
      `;
      res.status(201).json(service[0]);

      // After the response and unawaited — see openSalesController.createOpenSale
      // for why every best-effort call site is written this way.
      recordAudit(req, {
        action: ACTIONS.service.create,
        entity_type: "service",
        entity_id: service[0].id,
        entity_label: service[0].service_name,
        changes: {
          service_name: service[0].service_name,
          price: service[0].price,
          freebies: service[0].freebies,
          fold_count: service[0].fold_count,
        },
      });
    } catch (error) {
      if (error?.code === "23505") {
        return res.status(409).json({ message: "A service with that name already exists" });
      }
      console.error("Error adding service", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const updateService = async (req, res) => {
    try {
      const { id } = req.params;
      const { service_name, price, freebies, fold_count } = req.body;

      let foldCountParam = null;
      if (fold_count !== undefined) {
        const checked = validateFoldCount(fold_count);
        if (!checked.ok) {
          return res.status(400).json({ message: checked.message });
        }
        foldCountParam = checked.value;
      }

      // Read first, only so the audit row can say what the values were. A
      // manager-only path a few times a day; the till never touches it, and the
      // UPDATE below stays the authority on whether the row exists.
      const [before] =
        await sql`SELECT * FROM services WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL`;

      const updated = await sql`
        UPDATE services
        SET service_name = COALESCE(${service_name}, service_name),
            price = COALESCE(${price}, price),
            freebies = COALESCE(${freebies !== undefined ? JSON.stringify(freebies) : null}, freebies),
            fold_count = COALESCE(${foldCountParam}, fold_count)
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        RETURNING *
      `;
      if (updated.length === 0) return res.status(404).json({ message: "Service not found" });
      res.status(200).json(updated[0]);

      recordAudit(req, {
        action: ACTIONS.service.update,
        entity_type: "service",
        entity_id: updated[0].id,
        entity_label: updated[0].service_name,
        changes: diff(before, updated[0], ["service_name", "price", "freebies", "fold_count"]),
      });
    } catch (error) {
      if (error?.code === "23505") {
        return res.status(409).json({ message: "A service with that name already exists" });
      }
      console.error("Error updating service", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  // POST /api/services/reorder
  /**
   * Renumbers `sort_order` to match the given list of ids, 1..N.
   *
   * All the UPDATEs go in one `sql.transaction`, since each neon-http tagged
   * template is otherwise its own auto-committed round trip and a failure
   * halfway would leave the catalog in an order nobody asked for.
   */
  const reorderServices = async (req, res) => {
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
            UPDATE services
            SET sort_order = ${index + 1}
            WHERE id = ${Number(id)} AND shop_id = ${req.shopId} AND deleted_at IS NULL
          `
        )
      );

      // Return the resulting list so the client can reconcile its optimistic order.
      const services = await selectOrdered(req.shopId);
      res.status(200).json(services);

      // One event for the whole reorder, never one per row.
      recordAudit(req, {
        action: ACTIONS.service.reorder,
        entity_type: "service",
        entity_label: `${orderedIds.length} services`,
        changes: { orderedIds: orderedIds.map(Number) },
      });
    } catch (error) {
      console.error("Error reordering services", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const deleteService = async (req, res) => {
    try {
      const { id } = req.params;
      const deleteReason = normalizeDeleteReason(req.body);
      const deleted = await sql`
        UPDATE services
        SET deleted_at = NOW(),
            deleted_by = ${req.user?.id ?? null},
            delete_reason = ${deleteReason}
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        RETURNING *
      `;
      if (deleted.length === 0) return res.status(404).json({ message: "Service not found" });
      res.status(200).json({ message: "Service deleted successfully" });

      recordAudit(req, {
        action: ACTIONS.service.delete,
        entity_type: "service",
        entity_id: deleted[0].id,
        entity_label: deleted[0].service_name,
        changes: {
          service_name: deleted[0].service_name,
          price: deleted[0].price,
          freebies: deleted[0].freebies,
          fold_count: deleted[0].fold_count,
          delete_reason: deleted[0].delete_reason ?? deleteReason,
        },
      });
    } catch (error) {
      const { status, message } = toErrorResponse(error);
      if (status === 500) console.error("Error deleting service", error);
      res.status(status).json({ message });
    }
  };

  return {
    getServices,
    createService,
    updateService,
    reorderServices,
    deleteService,
  };
}

export const {
  getServices,
  createService,
  updateService,
  reorderServices,
  deleteService,
} = makeServiceHandlers();
