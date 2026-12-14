import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import {
  canActorManageWorker,
  formatScheduleRow,
  parseMonthParam,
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

  const listSchedules = async (req, res) => {
    try {
      const { month, startDate, endDate, daysInMonth } = resolveRequestedMonth(
        req.query?.month
      );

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

      const workers = workerRows.map(formatWorkerSummary);
      const workerIdSet = new Set(workers.map((worker) => worker.user_id));

      const scheduleRows =
        workers.length === 0
          ? []
          : await sql`
              SELECT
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
              FROM duty_schedules
              WHERE shop_id = ${req.shopId}
                AND duty_date >= ${startDate}::date
                AND duty_date <= ${endDate}::date
              ORDER BY duty_date ASC, user_id ASC
            `;

      const visibleSchedules = scheduleRows
        .filter((row) => workerIdSet.has(Number(row.user_id)))
        .map(formatScheduleRow);

      res.status(200).json({
        month,
        start_date: startDate,
        end_date: endDate,
        days_in_month: daysInMonth,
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
      const parsed = parseScheduleEntries(req.body.entries, monthInfo);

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

      const upsertQueries = parsed.upserts.map(
        (entry) => sql`
          INSERT INTO duty_schedules (
            shop_id, user_id, duty_date, shift_label,
            start_time, end_time, notes, created_by, updated_at
          )
          VALUES (
            ${req.shopId},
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

      const deleteQueries = parsed.deletes.map(
        (entry) => sql`
          DELETE FROM duty_schedules
          WHERE shop_id = ${req.shopId}
            AND user_id = ${entry.user_id}
            AND duty_date = ${entry.duty_date}::date
          RETURNING id, user_id, duty_date::text AS duty_date
        `
      );

      const auditMonth =
        monthInfo?.month ??
        [...new Set(parsed.entries.map((entry) => entry.duty_date.slice(0, 7)))]
          .sort()
          .join(",");

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.scheduleUpdated,
        shop_id: req.shopId,
        entity_type: "duty_schedule",
        entity_id: null,
        entity_label: auditMonth || "bulk",
        changes: {
          month: auditMonth,
          upserted_count: parsed.upserts.length,
          deleted_count: parsed.deletes.length,
        },
      });

      const txResults = await sql.transaction([
        ...upsertQueries,
        ...deleteQueries,
        auditStmt,
      ]);

      const upserted = txResults
        .slice(0, parsed.upserts.length)
        .flat()
        .map(formatScheduleRow);

      const deleted = txResults
        .slice(
          parsed.upserts.length,
          parsed.upserts.length + parsed.deletes.length
        )
        .flat()
        .map((row) => ({
          id: row.id !== undefined && row.id !== null ? Number(row.id) : null,
          user_id: Number(row.user_id),
          duty_date:
            typeof row.duty_date === "string"
              ? row.duty_date.slice(0, 10)
              : String(row.duty_date),
        }));

      res.status(200).json({
        month: monthInfo?.month ?? null,
        upserted_count: parsed.upserts.length,
        deleted_count: parsed.deletes.length,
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
