import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import {
  canActorManageWorker,
  formatPayProfileRow,
  parsePositiveIntId,
  validatePayProfile,
} from "../utils/workforce.js";
import { validateWorkerCommissionRates } from "../utils/commissions.js";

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
                wpp.updated_at,
                COALESCE(
                  (
                    SELECT json_agg(
                      json_build_object(
                        'commission_type_id', wcr.commission_type_id,
                        'code', ct.code,
                        'name', ct.name,
                        'unit_label', ct.unit_label,
                        'default_rate', ct.default_rate::float8,
                        'is_active', ct.is_active,
                        'rate', CASE WHEN wcr.rate IS NULL THEN NULL ELSE wcr.rate::float8 END,
                        'is_enabled', wcr.is_enabled
                      )
                      ORDER BY ct.sort_order ASC, ct.id ASC
                    )
                    FROM worker_commission_rates wcr
                    JOIN commission_types ct
                      ON ct.id = wcr.commission_type_id AND ct.deleted_at IS NULL
                    WHERE wcr.shop_id = ${req.shopId}
                      AND wcr.user_id = u.id
                  ),
                  '[]'::json
                ) AS commission_rates
              FROM users u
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
                wpp.updated_at,
                COALESCE(
                  (
                    SELECT json_agg(
                      json_build_object(
                        'commission_type_id', wcr.commission_type_id,
                        'code', ct.code,
                        'name', ct.name,
                        'unit_label', ct.unit_label,
                        'default_rate', ct.default_rate::float8,
                        'is_active', ct.is_active,
                        'rate', CASE WHEN wcr.rate IS NULL THEN NULL ELSE wcr.rate::float8 END,
                        'is_enabled', wcr.is_enabled
                      )
                      ORDER BY ct.sort_order ASC, ct.id ASC
                    )
                    FROM worker_commission_rates wcr
                    JOIN commission_types ct
                      ON ct.id = wcr.commission_type_id AND ct.deleted_at IS NULL
                    WHERE wcr.shop_id = ${req.shopId}
                      AND wcr.user_id = u.id
                  ),
                  '[]'::json
                ) AS commission_rates
              FROM users u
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
        WHERE u.id = ${targetUserId}
      `;

      if (!target) {
        return res.status(404).json({ message: "Worker not found" });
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

      let commissionRatesPayload = null;
      let commissionTypeById = new Map();
      if (req.body?.commission_rates !== undefined) {
        const checkedRates = validateWorkerCommissionRates(
          req.body.commission_rates
        );
        if (!checkedRates.ok) {
          return res.status(400).json({ message: checkedRates.message });
        }
        commissionRatesPayload = checkedRates.value;
        if (commissionRatesPayload.length > 0) {
          const typeIds = commissionRatesPayload.map((r) => r.commission_type_id);
          const typeRows = await sql`
            SELECT id, code, default_rate
            FROM commission_types
            WHERE shop_id = ${req.shopId}
              AND deleted_at IS NULL
              AND id = ANY(${typeIds}::int[])
          `;
          commissionTypeById = new Map(
            typeRows.map((row) => [Number(row.id), row])
          );
          for (const item of commissionRatesPayload) {
            if (!commissionTypeById.has(item.commission_type_id)) {
              return res.status(400).json({
                message: "One or more commission types do not exist in this shop",
              });
            }
          }
        }
      }

      const v = { ...checked.value };
      if (commissionRatesPayload && req.body?.fold_rate === undefined) {
        const foldEntry = commissionRatesPayload.find(
          (item) => commissionTypeById.get(item.commission_type_id)?.code === "fold"
        );
        if (foldEntry) {
          const foldMeta = commissionTypeById.get(foldEntry.commission_type_id);
          v.fold_rate =
            foldEntry.rate !== null
              ? foldEntry.rate
              : Number(foldMeta?.default_rate ?? 0);
        }
      }

      const rateUpsertQueries = (commissionRatesPayload ?? []).map(
        (item) => sql`
          INSERT INTO worker_commission_rates (
            shop_id, user_id, commission_type_id, rate, is_enabled, updated_by, updated_at
          )
          VALUES (
            ${req.shopId},
            ${targetUserId},
            ${item.commission_type_id},
            ${item.rate},
            ${item.is_enabled},
            ${req.user?.id ?? null},
            NOW()
          )
          ON CONFLICT (shop_id, user_id, commission_type_id) DO UPDATE SET
            rate = EXCLUDED.rate,
            is_enabled = EXCLUDED.is_enabled,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW()
        `
      );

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
        ...rateUpsertQueries,
        auditQuery(req, {
          action: ACTIONS.payroll.profileUpdated,
          shop_id: req.shopId,
          entity_type: "worker_pay_profile",
          entity_id: targetUserId,
          entity_label: target.full_name || target.username,
          changes: {
            before: beforeSnapshot,
            after: {
              ...v,
              ...(commissionRatesPayload
                ? { commission_rates: commissionRatesPayload }
                : {}),
            },
          },
        }),
      ]);

      const saved = upsertedRows?.[0] ?? {};
      let savedCommissionRates;
      if (commissionRatesPayload !== null) {
        savedCommissionRates = await sql`
          SELECT
            wcr.commission_type_id,
            ct.code,
            ct.name,
            ct.unit_label,
            ct.default_rate::float8 AS default_rate,
            ct.is_active,
            CASE WHEN wcr.rate IS NULL THEN NULL ELSE wcr.rate::float8 END AS rate,
            wcr.is_enabled
          FROM worker_commission_rates wcr
          JOIN commission_types ct
            ON ct.id = wcr.commission_type_id AND ct.deleted_at IS NULL
          WHERE wcr.shop_id = ${req.shopId}
            AND wcr.user_id = ${targetUserId}
          ORDER BY ct.sort_order ASC, ct.id ASC
        `;
      }

      res.status(200).json(
        formatPayProfileRow({
          ...target,
          user_id: target.id,
          ...v,
          ...saved,
          profile_id: saved.id ?? existing?.id ?? 1,
          ...(savedCommissionRates !== undefined
            ? { commission_rates: savedCommissionRates }
            : {}),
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
