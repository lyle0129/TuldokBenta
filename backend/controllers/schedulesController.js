import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import {
  canActorManageWorker,
  formatScheduleRow,
  parseMonthParam,
  parsePositiveIntId,
  parseScheduleEntries,
} from "../utils/workforce.js";

function currentYearMonth(timeZone = "Asia/Manila", date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(date);
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // Fall back to UTC if timezone formatting is unavailable.
  }
  return date.toISOString().slice(0, 7);
}

const formatWorkerSummary = (row) => ({
  user_id: Number(row.user_id ?? row.id),
  username: row.username,
  full_name: row.full_name,
  role: row.role,
  is_active: Boolean(row.is_active),
  manager_id:
    row.manager_id === null || row.manager_id === undefined
      ? null
      : Number(row.manager_id),
});

/**
 * Factory for monthly duty schedule handlers; supports dependency injection in tests.
 */
export function makeScheduleHandlers({
  sql = defaultSql,
  auditQuery = defaultAuditQuery,
  now = () => new Date(),
} = {}) {
  const resolveRequestedMonth = (rawMonth) => {
    if (rawMonth === undefined) {
      return parseMonthParam(currentYearMonth("Asia/Manila", now()));
    }
    return parseMonthParam(rawMonth);
  };

  const resolveAccessibleShops = async (req) => {
    let rows;
    if (req.user?.role === "super_admin") {
      rows = await sql`
        SELECT id, name
        FROM shops
        WHERE is_active = TRUE
        ORDER BY name ASC, id ASC
      `;
    } else {
      const ids = Array.from(
        new Set(
          [...(req.user?.shops ?? []), req.shopId]
            .map((value) => parsePositiveIntId(value))
            .filter(Boolean)
        )
      );
      if (ids.length === 0) return [];
      rows = await sql`
        SELECT id, name
        FROM shops
        WHERE id = ANY(${ids}::int[])
          AND is_active = TRUE
        ORDER BY name ASC, id ASC
      `;
    }
    return rows.map((row) => ({
      id: Number(row.id),
      name: row.name,
    }));
  };

  const fetchWorkers = async (req) => {
    const workerRows =
      req.user?.role === "manager"
        ? await sql`
            SELECT
              u.id AS user_id,
              u.username,
              u.full_name,
              u.role,
              u.is_active,
              u.manager_id
            FROM users u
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
              u.manager_id
            FROM users u
            WHERE u.role = 'worker'
              AND u.is_active = TRUE
            ORDER BY u.full_name ASC, u.username ASC
          `;
    return workerRows.map(formatWorkerSummary);
  };

  const listSchedules = async (req, res) => {
    try {
      const { month, startDate, endDate, daysInMonth } = resolveRequestedMonth(
        req.query?.month
      );

      let scope = "shop";
      if (req.query?.scope !== undefined && req.query.scope !== "") {
        if (req.query.scope !== "shop" && req.query.scope !== "all") {
          return res.status(400).json({
            message: "scope must be 'shop' or 'all'",
          });
        }
        scope = req.query.scope;
      }

      let requestedShopId = null;
      if (req.query?.shop_id !== undefined && req.query.shop_id !== "") {
        requestedShopId = parsePositiveIntId(req.query.shop_id);
        if (!requestedShopId) {
          return res.status(400).json({
            message: "shop_id must be a valid positive integer",
          });
        }
      }

      const isSingleActiveShopFastPath =
        scope === "shop" &&
        (requestedShopId === null || requestedShopId === Number(req.shopId));

      if (isSingleActiveShopFastPath) {
        const workers = await fetchWorkers(req);
        const workerIdSet = new Set(workers.map((worker) => worker.user_id));

        const scheduleRows =
          workers.length === 0
            ? []
            : await sql`
                SELECT
                  ds.id,
                  ds.shop_id,
                  s.name AS shop_name,
                  ds.user_id,
                  ds.duty_date::text AS duty_date,
                  ds.shift_label,
                  ds.start_time::text AS start_time,
                  ds.end_time::text AS end_time,
                  ds.notes,
                  ds.created_by,
                  ds.created_at,
                  ds.updated_at
                FROM duty_schedules ds
                LEFT JOIN shops s
                  ON s.id = ds.shop_id
                WHERE ds.shop_id = ${req.shopId}
                  AND ds.duty_date >= ${startDate}::date
                  AND ds.duty_date <= ${endDate}::date
                ORDER BY ds.duty_date ASC, ds.user_id ASC
              `;

        const visibleSchedules = scheduleRows
          .filter((row) => workerIdSet.has(Number(row.user_id)))
          .map(formatScheduleRow);

        return res.status(200).json({
          month,
          start_date: startDate,
          end_date: endDate,
          days_in_month: daysInMonth,
          scope: "shop",
          workers,
          schedules: visibleSchedules,
        });
      }

      // Multi-shop (`scope=all`) or explicit different `shop_id`
      const allowedShops = await resolveAccessibleShops(req);
      let targetShopIds;
      if (requestedShopId !== null) {
        const allowed = allowedShops.some((s) => s.id === requestedShopId);
        if (!allowed) {
          return res.status(
            req.user?.role === "super_admin" ? 404 : 403
          ).json({
            message:
              req.user?.role === "super_admin"
                ? "Shop not found or inactive"
                : "You do not have access to this shop",
          });
        }
        targetShopIds = [requestedShopId];
      } else {
        targetShopIds = allowedShops.map((s) => s.id);
      }

      const workers = await fetchWorkers(req);
      const workerIdSet = new Set(workers.map((worker) => worker.user_id));

      const scheduleRows =
        workers.length === 0 || targetShopIds.length === 0
          ? []
          : await sql`
              SELECT
                ds.id,
                ds.shop_id,
                s.name AS shop_name,
                ds.user_id,
                ds.duty_date::text AS duty_date,
                ds.shift_label,
                ds.start_time::text AS start_time,
                ds.end_time::text AS end_time,
                ds.notes,
                ds.created_by,
                ds.created_at,
                ds.updated_at
              FROM duty_schedules ds
              LEFT JOIN shops s
                ON s.id = ds.shop_id
              WHERE ds.shop_id = ANY(${targetShopIds}::int[])
                AND ds.duty_date >= ${startDate}::date
                AND ds.duty_date <= ${endDate}::date
              ORDER BY ds.duty_date ASC, s.name ASC, ds.user_id ASC
            `;

      const visibleSchedules = scheduleRows
        .filter((row) => workerIdSet.has(Number(row.user_id)))
        .map(formatScheduleRow);

      res.status(200).json({
        month,
        start_date: startDate,
        end_date: endDate,
        days_in_month: daysInMonth,
        scope,
        shops: allowedShops,
        workers,
        schedules: visibleSchedules,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error listing duty schedules", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const bulkUpsertSchedules = async (req, res) => {
    try {
      if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return res.status(400).json({ message: "Request body must be an object" });
      }

      const monthInfo =
        req.body.month !== undefined ? parseMonthParam(req.body.month) : null;

      let defaultShopId = Number(req.shopId);
      if (
        req.body.shop_id !== undefined &&
        req.body.shop_id !== null &&
        req.body.shop_id !== ""
      ) {
        const parsedDefault = parsePositiveIntId(req.body.shop_id);
        if (!parsedDefault) {
          return res.status(400).json({
            message: "shop_id must be a valid positive integer",
          });
        }
        defaultShopId = parsedDefault;
      }

      const parsed = parseScheduleEntries(req.body.entries, monthInfo);

      const resolvedUpserts = parsed.upserts.map((entry) => ({
        ...entry,
        targetShopId: entry.shop_id ?? defaultShopId,
      }));
      const resolvedDeletes = parsed.deletes.map((entry) => ({
        ...entry,
        targetShopId: entry.shop_id ?? defaultShopId,
      }));
      const allResolved = [...resolvedUpserts, ...resolvedDeletes];
      const uniqueShopIds = [
        ...new Set(allResolved.map((entry) => Number(entry.targetShopId))),
      ];

      const needsCrossShopCheck = uniqueShopIds.some(
        (sid) => sid !== Number(req.shopId)
      );
      const shopNameById = new Map();
      if (needsCrossShopCheck) {
        const allowedShops = await resolveAccessibleShops(req);
        const allowedById = new Map(allowedShops.map((s) => [s.id, s.name]));
        for (const sid of uniqueShopIds) {
          if (!allowedById.has(sid)) {
            if (req.user?.role === "super_admin") {
              return res.status(404).json({
                message: `Shop ${sid} not found or inactive`,
              });
            }
            return res.status(403).json({
              message: "You do not have access to this shop",
            });
          }
          shopNameById.set(sid, allowedById.get(sid));
        }
      }

      const uniqueUserIds = [...new Set(parsed.entries.map((entry) => entry.user_id))];
      const targetRows = await sql`
        SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.manager_id
        FROM users u
        WHERE u.id = ANY(${uniqueUserIds})
      `;

      const targetById = new Map(
        targetRows.map((row) => [Number(row.id), row])
      );

      for (const userId of uniqueUserIds) {
        const target = targetById.get(userId);
        if (!target) {
          return res.status(404).json({
            message: `Worker ${userId} not found`,
          });
        }
        if (target.role !== "worker") {
          return res.status(403).json({
            message: "Duty schedules can only be assigned to worker accounts",
          });
        }
        if (!target.is_active) {
          return res.status(400).json({
            message: "Cannot update duty schedule for an inactive worker",
          });
        }
        if (!canActorManageWorker(req.user, target)) {
          return res.status(403).json({
            message: "You are not assigned to manage this worker",
          });
        }
      }

      const upsertQueries = resolvedUpserts.map(
        (entry) => sql`
          INSERT INTO duty_schedules (
            shop_id, user_id, duty_date, shift_label,
            start_time, end_time, notes, created_by, updated_at
          )
          VALUES (
            ${entry.targetShopId},
            ${entry.user_id},
            ${entry.duty_date}::date,
            ${entry.shift_label},
            CAST(${entry.start_time} AS TIME),
            CAST(${entry.end_time} AS TIME),
            ${entry.notes},
            ${req.user?.id ?? null},
            NOW()
          )
          ON CONFLICT (shop_id, user_id, duty_date) DO UPDATE SET
            shift_label = EXCLUDED.shift_label,
            start_time = EXCLUDED.start_time,
            end_time = EXCLUDED.end_time,
            notes = EXCLUDED.notes,
            created_by = EXCLUDED.created_by,
            updated_at = NOW()
          RETURNING
            id,
            shop_id,
            user_id,
            duty_date::text AS duty_date,
            shift_label,
            start_time::text AS start_time,
            end_time::text AS end_time,
            notes,
            created_by,
            created_at,
            updated_at
        `
      );

      const deleteQueries = resolvedDeletes.map(
        (entry) => sql`
          DELETE FROM duty_schedules
          WHERE shop_id = ${entry.targetShopId}
            AND user_id = ${entry.user_id}
            AND duty_date = ${entry.duty_date}::date
          RETURNING id, shop_id, user_id, duty_date::text AS duty_date
        `
      );

      const auditMonth =
        monthInfo?.month ??
        [...new Set(parsed.entries.map((entry) => entry.duty_date.slice(0, 7)))]
          .sort()
          .join(",");

      const auditStmts = uniqueShopIds.map((sid) =>
        auditQuery(req, {
          action: ACTIONS.payroll.scheduleUpdated,
          shop_id: sid,
          entity_type: "duty_schedule",
          entity_id: null,
          entity_label: auditMonth || "bulk",
          changes: {
            month: auditMonth,
            upserted_count: resolvedUpserts.filter(
              (entry) => entry.targetShopId === sid
            ).length,
            deleted_count: resolvedDeletes.filter(
              (entry) => entry.targetShopId === sid
            ).length,
          },
        })
      );

      const txResults = await sql.transaction([
        ...upsertQueries,
        ...deleteQueries,
        ...auditStmts,
      ]);

      const upserted = txResults
        .slice(0, resolvedUpserts.length)
        .flat()
        .map((row) =>
          formatScheduleRow({
            ...row,
            shop_name: shopNameById.get(Number(row.shop_id)) ?? row.shop_name ?? null,
          })
        );

      const deleted = txResults
        .slice(
          resolvedUpserts.length,
          resolvedUpserts.length + resolvedDeletes.length
        )
        .flat()
        .map((row) => ({
          id: row.id !== undefined && row.id !== null ? Number(row.id) : null,
          shop_id:
            row.shop_id !== undefined && row.shop_id !== null
              ? Number(row.shop_id)
              : null,
          user_id: Number(row.user_id),
          duty_date:
            typeof row.duty_date === "string"
              ? row.duty_date.slice(0, 10)
              : String(row.duty_date),
        }));

      res.status(200).json({
        month: monthInfo?.month ?? null,
        upserted_count: resolvedUpserts.length,
        deleted_count: resolvedDeletes.length,
        upserted,
        deleted,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error bulk updating duty schedules", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const getMySchedules = async (req, res) => {
    try {
      const { month, startDate, endDate, daysInMonth } = resolveRequestedMonth(
        req.query?.month
      );

      const rows = await sql`
        SELECT
          ds.id,
          ds.shop_id,
          s.name AS shop_name,
          ds.user_id,
          ds.duty_date::text AS duty_date,
          ds.shift_label,
          ds.start_time::text AS start_time,
          ds.end_time::text AS end_time,
          ds.notes,
          ds.created_by,
          ds.created_at,
          ds.updated_at
        FROM duty_schedules ds
        LEFT JOIN shops s
          ON s.id = ds.shop_id
        WHERE ds.user_id = ${req.user.id}
          AND ds.duty_date >= ${startDate}::date
          AND ds.duty_date <= ${endDate}::date
        ORDER BY ds.duty_date ASC, ds.shop_id ASC
      `;

      res.status(200).json({
        month,
        start_date: startDate,
        end_date: endDate,
        days_in_month: daysInMonth,
        schedules: rows.map(formatScheduleRow),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error fetching personal duty schedule", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  return { listSchedules, bulkUpsertSchedules, getMySchedules };
}

export const { listSchedules, bulkUpsertSchedules, getMySchedules } =
  makeScheduleHandlers();
