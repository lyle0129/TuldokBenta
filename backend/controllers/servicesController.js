import { sql as defaultSql } from "../config/db.js";
import { invalidOrderedIds } from "../utils/reorder.js";
import { recordAudit as defaultRecordAudit, diff, ACTIONS } from "../utils/audit.js";
import { toErrorResponse } from "../utils/saleItems.js";
import { normalizeDeleteReason } from "../utils/softDelete.js";
import { validateFoldCount } from "../utils/workforce.js";
import { validateServiceCommissions } from "../utils/commissions.js";

/**
 * Factory for service catalog route handlers; supports dependency injection in tests.
 */
export function makeServiceHandlers({
  sql = defaultSql,
  recordAudit = defaultRecordAudit,
} = {}) {
  /** Ordering used everywhere: the admin's custom order, then name for un-numbered rows. */
  const selectOrdered = (shopId) =>
    sql`
      SELECT
        s.*,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'commission_type_id', sc.commission_type_id,
                'code', ct.code,
                'name', ct.name,
                'unit_label', ct.unit_label,
                'split_mode', ct.split_mode,
                'is_active', ct.is_active,
                'units_per_qty', sc.units_per_qty::float8,
                'is_enabled', sc.is_enabled
              )
              ORDER BY ct.sort_order ASC, ct.id ASC
            )
            FROM service_commissions sc
            JOIN commission_types ct
              ON ct.id = sc.commission_type_id AND ct.deleted_at IS NULL
            WHERE sc.service_id = s.id
              AND sc.shop_id = s.shop_id
          ),
          '[]'::json
        ) AS commissions
      FROM services s
      WHERE s.shop_id = ${shopId}
        AND s.deleted_at IS NULL
      ORDER BY s.sort_order NULLS LAST, s.service_name ASC
    `;

  const getServices = async (req, res) => {
    try {
      const services = await selectOrdered(req.shopId);
      res.status(200).json(services);
    } catch (error) {
      console.error("Error fetching services", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const loadServiceCommissions = async (shopId, serviceId) => {
    const rows = await sql`
      SELECT
        sc.commission_type_id,
        ct.code,
        ct.name,
        ct.unit_label,
        ct.split_mode,
        ct.is_active,
        sc.units_per_qty::float8 AS units_per_qty,
        sc.is_enabled
      FROM service_commissions sc
      JOIN commission_types ct
        ON ct.id = sc.commission_type_id AND ct.deleted_at IS NULL
      WHERE sc.service_id = ${serviceId}
        AND sc.shop_id = ${shopId}
      ORDER BY ct.sort_order ASC, ct.id ASC
    `;
    return rows;
  };

  const resolveValidatedCommissions = async (shopId, rawCommissions) => {
    const checked = validateServiceCommissions(rawCommissions);
    if (!checked.ok) {
      return { ok: false, status: 400, message: checked.message };
    }
    const items = checked.value;
    if (items.length === 0) {
      return { ok: true, items: [], typeById: new Map() };
    }
    const typeIds = items.map((c) => c.commission_type_id);
    const typeRows = await sql`
      SELECT id, code
      FROM commission_types
      WHERE shop_id = ${shopId}
        AND deleted_at IS NULL
        AND id = ANY(${typeIds}::int[])
    `;
    const typeById = new Map(typeRows.map((row) => [Number(row.id), row]));
    for (const item of items) {
      if (!typeById.has(item.commission_type_id)) {
        return {
          ok: false,
          status: 400,
          message: "One or more commission types do not exist in this shop",
        };
      }
    }
    return { ok: true, items, typeById };
  };

  const createService = async (req, res) => {
    try {
      const { service_name, price, freebies, fold_count, commissions } = req.body;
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

      let commissionPayload = null;
      if (commissions !== undefined) {
        const resolved = await resolveValidatedCommissions(req.shopId, commissions);
        if (!resolved.ok) {
          return res.status(resolved.status).json({ message: resolved.message });
        }
        commissionPayload = resolved;
        if (fold_count === undefined) {
          const foldEntry = resolved.items.find(
            (item) => resolved.typeById.get(item.commission_type_id)?.code === "fold"
          );
          if (foldEntry) {
            foldCount = foldEntry.is_enabled
              ? Math.min(1000, Math.max(0, Math.round(foldEntry.units_per_qty)))
              : 0;
          }
        }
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
      const created = service[0];

      let savedCommissions = [];
      if (commissionPayload && commissionPayload.items.length > 0) {
        await sql.transaction(
          commissionPayload.items.map(
            (item) => sql`
              INSERT INTO service_commissions (
                shop_id, service_id, commission_type_id, units_per_qty, is_enabled, updated_at
              )
              VALUES (
                ${req.shopId},
                ${created.id},
                ${item.commission_type_id},
                ${item.units_per_qty},
                ${item.is_enabled},
                NOW()
              )
              ON CONFLICT (service_id, commission_type_id) DO UPDATE SET
                units_per_qty = EXCLUDED.units_per_qty,
                is_enabled = EXCLUDED.is_enabled,
                updated_at = NOW()
            `
          )
        );
        savedCommissions = await loadServiceCommissions(req.shopId, created.id);
      }

      res.status(201).json(
        commissionPayload ? { ...created, commissions: savedCommissions } : created
      );

      // After the response and unawaited — see openSalesController.createOpenSale
      // for why every best-effort call site is written this way.
      recordAudit(req, {
        action: ACTIONS.service.create,
        entity_type: "service",
        entity_id: created.id,
        entity_label: created.service_name,
        changes: {
          service_name: created.service_name,
          price: created.price,
          freebies: created.freebies,
          fold_count: created.fold_count,
          ...(commissionPayload ? { commissions: commissionPayload.items } : {}),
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
      const { service_name, price, freebies, fold_count, commissions } = req.body;

      let foldCountParam = null;
      if (fold_count !== undefined) {
        const checked = validateFoldCount(fold_count);
        if (!checked.ok) {
          return res.status(400).json({ message: checked.message });
        }
        foldCountParam = checked.value;
      }

      let commissionPayload = null;
      if (commissions !== undefined) {
        const resolved = await resolveValidatedCommissions(req.shopId, commissions);
        if (!resolved.ok) {
          return res.status(resolved.status).json({ message: resolved.message });
        }
        commissionPayload = resolved;
        if (fold_count === undefined) {
          const foldEntry = resolved.items.find(
            (item) => resolved.typeById.get(item.commission_type_id)?.code === "fold"
          );
          if (foldEntry) {
            foldCountParam = foldEntry.is_enabled
              ? Math.min(1000, Math.max(0, Math.round(foldEntry.units_per_qty)))
              : 0;
          }
        }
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
      const updatedRow = updated[0];

      let savedCommissions = null;
      if (commissionPayload) {
        if (commissionPayload.items.length > 0) {
          await sql.transaction(
            commissionPayload.items.map(
              (item) => sql`
                INSERT INTO service_commissions (
                  shop_id, service_id, commission_type_id, units_per_qty, is_enabled, updated_at
                )
                VALUES (
                  ${req.shopId},
                  ${updatedRow.id},
                  ${item.commission_type_id},
                  ${item.units_per_qty},
                  ${item.is_enabled},
                  NOW()
                )
                ON CONFLICT (service_id, commission_type_id) DO UPDATE SET
                  units_per_qty = EXCLUDED.units_per_qty,
                  is_enabled = EXCLUDED.is_enabled,
                  updated_at = NOW()
              `
            )
          );
        }
        savedCommissions = await loadServiceCommissions(req.shopId, updatedRow.id);
      }

      res.status(200).json(
        commissionPayload ? { ...updatedRow, commissions: savedCommissions } : updatedRow
      );

      recordAudit(req, {
        action: ACTIONS.service.update,
        entity_type: "service",
        entity_id: updatedRow.id,
        entity_label: updatedRow.service_name,
        changes: {
          ...diff(before, updatedRow, ["service_name", "price", "freebies", "fold_count"]),
          ...(commissionPayload ? { commissions: commissionPayload.items } : {}),
        },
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
