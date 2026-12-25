import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import { normalizeDeleteReason } from "../utils/softDelete.js";
import { parsePositiveIntId } from "../utils/workforce.js";
import {
  formatCommissionTypeRow,
  validateCommissionTypeCreate,
  validateCommissionTypeUpdate,
} from "../utils/commissions.js";

/**
 * Factory for shop-scoped commission type CRUD handlers; supports dependency
 * injection in unit tests.
 */
export function makeCommissionHandlers({
  sql = defaultSql,
  auditQuery = defaultAuditQuery,
} = {}) {
  /**
   * GET /api/payroll/commissions
   */
  const listCommissionTypes = async (req, res) => {
    try {
      const rows = await sql`
        SELECT
          ct.id,
          ct.shop_id,
          ct.code,
          ct.name,
          ct.unit_label,
          ct.default_rate,
          ct.split_mode,
          ct.calc_mode,
          ct.is_active,
          ct.sort_order,
          ct.created_by,
          ct.created_at,
          ct.updated_at,
          (
            SELECT COUNT(*)::int
            FROM service_commissions sc
            JOIN services s
              ON s.id = sc.service_id AND s.deleted_at IS NULL
            WHERE sc.shop_id = ct.shop_id
              AND sc.commission_type_id = ct.id
              AND sc.is_enabled = TRUE
          ) AS service_count,
          CASE
            WHEN ct.calc_mode = 'fixed_amount' THEN (
              SELECT COUNT(*)::int
              FROM inventory inv
              WHERE inv.shop_id = ct.shop_id
                AND inv.deleted_at IS NULL
                AND inv.commission_enabled = TRUE
                AND inv.commission_amount > 0
            )
            ELSE 0
          END AS item_count
        FROM commission_types ct
        WHERE ct.shop_id = ${req.shopId}
          AND ct.deleted_at IS NULL
        ORDER BY ct.sort_order ASC, ct.id ASC
      `;

      res.status(200).json({
        commissions: rows.map(formatCommissionTypeRow),
      });
    } catch (error) {
      console.error("Error listing commission types", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * POST /api/payroll/commissions
   */
  const createCommissionType = async (req, res) => {
    try {
      const parsed = validateCommissionTypeCreate(req.body);

      const allocRows = await sql`
        SELECT nextval(pg_get_serial_sequence('commission_types', 'id'))::int AS id
      `;
      const newId = Number(allocRows[0]?.id);
      if (!Number.isSafeInteger(newId) || newId <= 0) {
        throw new Error("Failed to allocate commission type id");
      }

      const insertStmt = sql`
        INSERT INTO commission_types (
          id, shop_id, code, name, unit_label, default_rate,
          split_mode, is_active, sort_order, created_by, updated_at
        )
        VALUES (
          ${newId},
          ${req.shopId},
          ${parsed.code},
          ${parsed.name},
          ${parsed.unit_label},
          ${parsed.default_rate},
          ${parsed.split_mode},
          ${parsed.is_active},
          (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM commission_types WHERE shop_id = ${req.shopId} AND deleted_at IS NULL),
          ${req.user?.id ?? null},
          NOW()
        )
        RETURNING *
      `;

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.commissionCreated,
        shop_id: req.shopId,
        entity_type: "commission_type",
        entity_id: newId,
        entity_label: `${parsed.name} (${parsed.code})`,
        changes: parsed,
      });

      const [insertedRows] = await sql.transaction([insertStmt, auditStmt]);
      const created = insertedRows?.[0];

      res.status(201).json({
        commission: formatCommissionTypeRow({ ...created, service_count: 0 }),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      if (error?.code === "23505") {
        return res.status(409).json({
          message: "A commission type with that code already exists in this shop",
        });
      }
      console.error("Error creating commission type", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * PUT /api/payroll/commissions/:id
   */
  const updateCommissionType = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid commission type id" });
      }

      const patch = validateCommissionTypeUpdate(req.body);

      const existingRows = await sql`
        SELECT *
        FROM commission_types
        WHERE id = ${id}
          AND shop_id = ${req.shopId}
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ message: "Commission type not found" });
      }

      const nextName = patch.name ?? existing.name;
      const nextUnitLabel = patch.unit_label ?? existing.unit_label;
      const nextDefaultRate =
        patch.default_rate !== undefined
          ? patch.default_rate
          : Number(existing.default_rate);
      const nextSplitMode = patch.split_mode ?? existing.split_mode;
      const nextIsActive =
        patch.is_active !== undefined
          ? patch.is_active
          : Boolean(existing.is_active);

      const updateStmt = sql`
        UPDATE commission_types
        SET
          name = ${nextName},
          unit_label = ${nextUnitLabel},
          default_rate = ${nextDefaultRate},
          split_mode = ${nextSplitMode},
          is_active = ${nextIsActive},
          updated_at = NOW()
        WHERE id = ${id}
          AND shop_id = ${req.shopId}
          AND deleted_at IS NULL
        RETURNING *
      `;

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.commissionUpdated,
        shop_id: req.shopId,
        entity_type: "commission_type",
        entity_id: id,
        entity_label: `${nextName} (${existing.code})`,
        changes: {
          before: {
            name: existing.name,
            unit_label: existing.unit_label,
            default_rate: Number(existing.default_rate),
            split_mode: existing.split_mode,
            is_active: Boolean(existing.is_active),
          },
          after: {
            name: nextName,
            unit_label: nextUnitLabel,
            default_rate: nextDefaultRate,
            split_mode: nextSplitMode,
            is_active: nextIsActive,
          },
        },
      });

      const [updatedRows] = await sql.transaction([updateStmt, auditStmt]);
      const updated = updatedRows?.[0];
      if (!updated) {
        return res.status(404).json({ message: "Commission type not found" });
      }

      res.status(200).json({
        commission: formatCommissionTypeRow(updated),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error updating commission type", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * DELETE /api/payroll/commissions/:id
   */
  const deleteCommissionType = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid commission type id" });
      }

      const deleteReason = normalizeDeleteReason(req.body);

      const existingRows = await sql`
        SELECT id, code, name, is_active
        FROM commission_types
        WHERE id = ${id}
          AND shop_id = ${req.shopId}
          AND deleted_at IS NULL
        LIMIT 1
      `;
      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ message: "Commission type not found" });
      }

      const deleteStmt = sql`
        UPDATE commission_types
        SET
          is_active = FALSE,
          deleted_at = NOW(),
          deleted_by = ${req.user?.id ?? null},
          delete_reason = ${deleteReason},
          updated_at = NOW()
        WHERE id = ${id}
          AND shop_id = ${req.shopId}
          AND deleted_at IS NULL
        RETURNING *
      `;

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.commissionDeleted,
        shop_id: req.shopId,
        entity_type: "commission_type",
        entity_id: id,
        entity_label: `${existing.name} (${existing.code})`,
        changes: {
          code: existing.code,
          name: existing.name,
          delete_reason: deleteReason,
        },
      });

      const [deletedRows] = await sql.transaction([deleteStmt, auditStmt]);
      const deleted = deletedRows?.[0];
      if (!deleted) {
        return res.status(404).json({ message: "Commission type not found" });
      }

      res.status(200).json({
        deleted: true,
        id,
        commission: formatCommissionTypeRow(deleted),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error deleting commission type", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  return {
    listCommissionTypes,
    createCommissionType,
    updateCommissionType,
    deleteCommissionType,
  };
}

export const {
  listCommissionTypes,
  createCommissionType,
  updateCommissionType,
  deleteCommissionType,
} = makeCommissionHandlers();
