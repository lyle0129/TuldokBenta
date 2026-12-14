import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import {
  canActorManageWorker,
  formatPayProfileRow,
  parsePositiveIntId,
  validatePayProfile,
} from "../utils/workforce.js";

/**
 * Factory for worker pay profile handlers; supports dependency injection in tests.
 */
export function makePayrollProfileHandlers({
  sql = defaultSql,
  auditQuery = defaultAuditQuery,
} = {}) {
  const listPayProfiles = async (req, res) => {
    try {
      const rows =
        req.user?.role === "manager"
          ? await sql`
              SELECT
                u.id AS user_id,
                u.username,
                u.full_name,
                u.role,
                u.is_active,
                u.manager_id,
                wpp.id AS profile_id,
                wpp.daily_rate,
                wpp.ot_hourly_rate,
                wpp.fold_rate,
                wpp.standard_shift_hours,
                wpp.half_day_threshold_hours,
                wpp.updated_by,
                wpp.updated_at
              FROM users u
              INNER JOIN user_shops us
                ON us.user_id = u.id AND us.shop_id = ${req.shopId}
              LEFT JOIN worker_pay_profiles wpp
                ON wpp.user_id = u.id AND wpp.shop_id = ${req.shopId}
              WHERE u.role = 'worker'
                AND u.is_active = TRUE
                AND (u.manager_id IS NULL OR u.manager_id = ${req.user.id})
              ORDER BY u.full_name ASC, u.username ASC
            `
          : await sql`
              SELECT
                u.id AS user_id,
                u.username,
                u.full_name,
                u.role,
                u.is_active,
                u.manager_id,
                wpp.id AS profile_id,
                wpp.daily_rate,
                wpp.ot_hourly_rate,
                wpp.fold_rate,
                wpp.standard_shift_hours,
                wpp.half_day_threshold_hours,
                wpp.updated_by,
                wpp.updated_at
              FROM users u
              INNER JOIN user_shops us
                ON us.user_id = u.id AND us.shop_id = ${req.shopId}
              LEFT JOIN worker_pay_profiles wpp
                ON wpp.user_id = u.id AND wpp.shop_id = ${req.shopId}
              WHERE u.role = 'worker'
                AND u.is_active = TRUE
              ORDER BY u.full_name ASC, u.username ASC
            `;

      res.status(200).json(rows.map(formatPayProfileRow));
    } catch (error) {
      console.error("Error listing pay profiles", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const upsertPayProfile = async (req, res) => {
    try {
      const targetUserId = parsePositiveIntId(req.params.userId);
      if (!targetUserId) {
        return res.status(400).json({ message: "Invalid worker user id" });
      }

      const checked = validatePayProfile(req.body);
      if (!checked.ok) {
        return res.status(400).json({ message: checked.message });
      }

      const [target] = await sql`
        SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.manager_id
        FROM users u
        INNER JOIN user_shops us
          ON us.user_id = u.id AND us.shop_id = ${req.shopId}
        WHERE u.id = ${targetUserId}
      `;

      if (!target) {
        return res.status(404).json({ message: "Worker not found in this shop" });
      }
      if (target.role !== "worker") {
        return res.status(400).json({
          message: "Pay profiles can only be configured for worker accounts",
        });
      }
      if (!target.is_active) {
        return res.status(400).json({
          message: "Cannot update pay profile for an inactive worker",
        });
      }
      if (!canActorManageWorker(req.user, target)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }

      const [existing] = await sql`
        SELECT
          id,
          daily_rate,
          ot_hourly_rate,
          fold_rate,
          standard_shift_hours,
          half_day_threshold_hours
        FROM worker_pay_profiles
        WHERE shop_id = ${req.shopId} AND user_id = ${targetUserId}
      `;

      const beforeSnapshot = existing
        ? {
            daily_rate: Number(existing.daily_rate),
            ot_hourly_rate: Number(existing.ot_hourly_rate),
            fold_rate: Number(existing.fold_rate),
            standard_shift_hours: Number(existing.standard_shift_hours),
            half_day_threshold_hours: Number(existing.half_day_threshold_hours),
          }
        : null;

      const v = checked.value;
      const [upsertedRows] = await sql.transaction([
        sql`
          INSERT INTO worker_pay_profiles (
            shop_id, user_id, daily_rate, ot_hourly_rate, fold_rate,
            standard_shift_hours, half_day_threshold_hours, updated_by, updated_at
          )
          VALUES (
            ${req.shopId},
            ${targetUserId},
            ${v.daily_rate},
            ${v.ot_hourly_rate},
            ${v.fold_rate},
            ${v.standard_shift_hours},
            ${v.half_day_threshold_hours},
            ${req.user?.id ?? null},
            NOW()
          )
          ON CONFLICT (shop_id, user_id) DO UPDATE SET
            daily_rate = EXCLUDED.daily_rate,
            ot_hourly_rate = EXCLUDED.ot_hourly_rate,
            fold_rate = EXCLUDED.fold_rate,
            standard_shift_hours = EXCLUDED.standard_shift_hours,
            half_day_threshold_hours = EXCLUDED.half_day_threshold_hours,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
          RETURNING *
        `,
        auditQuery(req, {
          action: ACTIONS.payroll.profileUpdated,
          shop_id: req.shopId,
          entity_type: "worker_pay_profile",
          entity_id: targetUserId,
          entity_label: target.full_name || target.username,
          changes: {
            before: beforeSnapshot,
            after: v,
          },
        }),
      ]);

      const saved = upsertedRows?.[0] ?? {};
      res.status(200).json(
        formatPayProfileRow({
          ...target,
          user_id: target.id,
          ...v,
          ...saved,
          profile_id: saved.id ?? existing?.id ?? 1,
        })
      );
    } catch (error) {
      console.error("Error upserting pay profile", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  return { listPayProfiles, upsertPayProfile };
}

export const { listPayProfiles, upsertPayProfile } = makePayrollProfileHandlers();
