import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import {
  DEFAULT_SHOP_TIMEZONE,
  computeDailyFoldSplit,
  computeSaleFolds,
  computeShiftSuggestion,
  formatAttendanceRow,
  localDateInTimeZone,
  normalizeDeleteReason,
  parseDateRange,
  toUtcDate,
  toUtcIso,
  validateBreakMinutes,
  validateManagerAttendanceCreate,
  validateManagerAttendanceUpdate,
  validateNotes,
} from "../utils/attendance.js";
import {
  DEFAULT_PAY_PROFILE,
  canActorManageWorker,
  parsePositiveIntId,
} from "../utils/workforce.js";
import {
  buildDailyCommissionPools,
  computeDailyCommissionSplits,
  computeSaleCommissions,
  parseJsonArray,
  parseJsonObject,
  resolveEffectiveWorkerRates,
  round2 as round2Comm,
} from "../utils/commissions.js";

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

const formatKioskWorkerSummary = (row) => ({
  user_id: Number(row.user_id ?? row.id),
  username: row.username,
  full_name: row.full_name ?? null,
  is_active: Boolean(row.is_active),
});

/**
 * Factory for worker & manager attendance handlers (ADR-004);
 * supports dependency injection for unit tests.
 */
export function makeAttendanceHandlers({
  sql = defaultSql,
  auditQuery = defaultAuditQuery,
  now = () => new Date(),
  shopTimezone = DEFAULT_SHOP_TIMEZONE,
} = {}) {
  const fetchPayProfile = async (shopId, userId) => {
    const rows = await sql`
      SELECT
        standard_shift_hours,
        half_day_threshold_hours
      FROM worker_pay_profiles
      WHERE shop_id = ${shopId}
        AND user_id = ${userId}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) return DEFAULT_PAY_PROFILE;
    return {
      standard_shift_hours: Number(
        row.standard_shift_hours ?? DEFAULT_PAY_PROFILE.standard_shift_hours
      ),
      half_day_threshold_hours: Number(
        row.half_day_threshold_hours ??
          DEFAULT_PAY_PROFILE.half_day_threshold_hours
      ),
    };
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

  const resolveTargetShopId = async (req, requestedShopId) => {
    if (
      requestedShopId === undefined ||
      requestedShopId === null ||
      requestedShopId === "" ||
      Number(requestedShopId) === Number(req.shopId)
    ) {
      return { shopId: Number(req.shopId) };
    }

    const targetShopId = parsePositiveIntId(requestedShopId);
    if (!targetShopId) {
      return {
        errorStatus: 400,
        errorMessage: "shop_id must be a valid positive integer",
      };
    }

    if (req.user?.role === "manager") {
      const allowedIds = (req.user?.shops ?? []).map(Number);
      if (!allowedIds.includes(targetShopId)) {
        return {
          errorStatus: 403,
          errorMessage: "You do not have access to this shop",
        };
      }
    }

    const rows = await sql`
      SELECT id, name
      FROM shops
      WHERE id = ${targetShopId}
        AND is_active = TRUE
      LIMIT 1
    `;
    if (!rows[0]) {
      return {
        errorStatus: 404,
        errorMessage: "Shop not found or inactive",
      };
    }

    return { shopId: targetShopId, shopName: rows[0].name };
  };

  /**
   * GET /api/attendance/mine?from=&to=
   * Returns the signed-in user's non-deleted attendance logs across ALL shops,
   * plus their active open shift (if any) in `req.shopId`.
   */
  const getMyAttendance = async (req, res) => {
    try {
      const { from, to } = parseDateRange(
        { from: req.query?.from, to: req.query?.to },
        { shopTimezone, now }
      );

      const logRows = await sql`
        SELECT
          a.id,
          a.shop_id,
          s.name AS shop_name,
          a.user_id,
          a.work_date::text AS work_date,
          a.time_in,
          a.time_out,
          a.break_minutes,
          a.day_fraction,
          a.ot_hours,
          a.fold_share_override,
          a.commission_overrides,
          a.source,
          a.notes,
          a.edited_by,
          a.created_at,
          a.updated_at
        FROM attendance_logs a
        LEFT JOIN shops s
          ON s.id = a.shop_id
        WHERE a.user_id = ${req.user.id}
          AND a.deleted_at IS NULL
          AND a.work_date >= ${from}::date
          AND a.work_date <= ${to}::date
        ORDER BY a.work_date DESC, a.id DESC
      `;

      const openShiftRows = await sql`
        SELECT
          a.id,
          a.shop_id,
          s.name AS shop_name,
          a.user_id,
          a.work_date::text AS work_date,
          a.time_in,
          a.time_out,
          a.break_minutes,
          a.day_fraction,
          a.ot_hours,
          a.fold_share_override,
          a.commission_overrides,
          a.source,
          a.notes,
          a.edited_by,
          a.created_at,
          a.updated_at
        FROM attendance_logs a
        LEFT JOIN shops s
          ON s.id = a.shop_id
        WHERE a.shop_id = ${req.shopId}
          AND a.user_id = ${req.user.id}
          AND a.time_in IS NOT NULL
          AND a.time_out IS NULL
          AND a.deleted_at IS NULL
        ORDER BY a.work_date DESC, a.id DESC
        LIMIT 1
      `;

      res.status(200).json({
        from,
        to,
        open_shift: openShiftRows[0]
          ? formatAttendanceRow(openShiftRows[0])
          : null,
        logs: logRows.map(formatAttendanceRow),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error fetching personal attendance", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  const resolveClockTargetUser = async (req, { mode = "clock-in" } = {}) => {
    const rawUserId = req.body?.user_id;
    if (rawUserId === undefined || rawUserId === null || rawUserId === "") {
      return {
        userId: Number(req.user.id),
        username: req.user?.username ?? String(req.user.id),
        full_name: req.user?.full_name ?? null,
        viaKiosk: false,
      };
    }

    const targetUserId = parsePositiveIntId(rawUserId);
    if (!targetUserId) {
      return { errorStatus: 400, errorMessage: "Invalid worker user_id" };
    }

    const rows = await sql`
      SELECT id, username, full_name, role, is_active
      FROM users
      WHERE id = ${targetUserId}
      LIMIT 1
    `;
    const target = rows[0];
    if (!target) {
      return { errorStatus: 404, errorMessage: "Worker not found" };
    }
    if (target.role !== "worker") {
      return {
        errorStatus: 400,
        errorMessage: "Only worker accounts can use the Time Clock",
      };
    }
    if (!target.is_active) {
      return {
        errorStatus: 400,
        errorMessage: "Inactive workers cannot use the Time Clock",
      };
    }

    const viaKiosk = Number(target.id) !== Number(req.user.id);
    if (viaKiosk && req.user?.role === "worker") {
      if (mode === "clock-in") {
        const allowedRows = await sql`
          SELECT 1
          FROM kiosk_clock_in_workers
          WHERE kiosk_user_id = ${req.user.id}
            AND worker_user_id = ${targetUserId}
          LIMIT 1
        `;
        if (allowedRows.length === 0) {
          return {
            errorStatus: 403,
            errorMessage:
              "This account is not configured to clock in the selected worker",
          };
        }
      } else if (mode === "clock-out") {
        const kioskRows = await sql`
          SELECT 1
          FROM kiosk_clock_in_workers
          WHERE kiosk_user_id = ${req.user.id}
          LIMIT 1
        `;
        if (kioskRows.length === 0) {
          return {
            errorStatus: 403,
            errorMessage: "This account is not configured as a Time Clock",
          };
        }
      }
    }

    return {
      userId: Number(target.id),
      username: target.username,
      full_name: target.full_name ?? null,
      viaKiosk,
    };
  };

  /**
   * GET /api/attendance/kiosk
   * Returns allowed workers for the shop-phone Time Clock:
   * - `worker` callers see only workers configured in `kiosk_clock_in_workers`.
   *   If none are configured, returns `kiosk_configured: false, workers: [], logs: []`.
   * - `manager` / `super_admin` callers see all active workers (excluding self).
   */
  const getTimeClock = async (req, res) => {
    try {
      const currentTime = toUtcDate(now()) ?? new Date();
      const today = localDateInTimeZone(currentTime, shopTimezone);

      const isWorkerCaller = req.user?.role === "worker";
      const workerRows = isWorkerCaller
        ? await sql`
            SELECT u.id AS user_id, u.username, u.full_name, u.is_active
            FROM kiosk_clock_in_workers kcw
            INNER JOIN users u
              ON u.id = kcw.worker_user_id
            WHERE kcw.kiosk_user_id = ${req.user.id}
              AND u.role = 'worker'
              AND u.is_active = TRUE
              AND u.id <> ${req.user.id}
            ORDER BY u.full_name ASC, u.username ASC
          `
        : await sql`
            SELECT u.id AS user_id, u.username, u.full_name, u.is_active
            FROM users u
            WHERE u.role = 'worker'
              AND u.is_active = TRUE
              AND u.id <> ${req.user.id}
            ORDER BY u.full_name ASC, u.username ASC
          `;

      if (isWorkerCaller && workerRows.length === 0) {
        return res.status(200).json({
          today,
          kiosk_configured: false,
          workers: [],
          logs: [],
        });
      }

      const logRows = await sql`
        SELECT
          a.id,
          a.shop_id,
          a.user_id,
          u.username,
          u.full_name,
          a.work_date::text AS work_date,
          a.time_in,
          a.time_out,
          a.break_minutes,
          a.day_fraction,
          a.ot_hours,
          a.fold_share_override,
          a.source,
          a.notes,
          a.edited_by,
          a.created_at,
          a.updated_at
        FROM attendance_logs a
        LEFT JOIN users u
          ON u.id = a.user_id
        WHERE a.shop_id = ${req.shopId}
          AND a.deleted_at IS NULL
          AND (
            a.work_date = ${today}::date
            OR (a.time_in IS NOT NULL AND a.time_out IS NULL)
          )
        ORDER BY (a.time_out IS NOT NULL) ASC, a.time_in DESC, a.id DESC
      `;

      res.status(200).json({
        today,
        kiosk_configured: true,
        workers: workerRows.map(formatKioskWorkerSummary),
        logs: logRows.map(formatAttendanceRow),
      });
    } catch (error) {
      console.error("Error fetching shop time clock", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * POST /api/attendance/clock-in
   * Clocks a worker in for today's shop-local `work_date` in `req.shopId`.
   * Accepts optional `user_id` for the shop-phone Time Clock kiosk.
   */
  const clockIn = async (req, res) => {
    let hasExplicitUser = false;
    try {
      const notes =
        req.body?.notes !== undefined ? validateNotes(req.body.notes) : null;

      const resolved = await resolveClockTargetUser(req, { mode: "clock-in" });
      if (resolved.errorStatus) {
        return res.status(resolved.errorStatus).json({
          message: resolved.errorMessage,
        });
      }
      const { userId: targetUserId, username: targetUsername, full_name: targetFullName, viaKiosk } = resolved;
      hasExplicitUser = req.body?.user_id !== undefined && req.body?.user_id !== null && req.body?.user_id !== "";

      const clockInTime = toUtcDate(now()) ?? new Date();
      const clockInIso = clockInTime.toISOString();
      const workDate = localDateInTimeZone(clockInTime, shopTimezone);

      const existing = await sql`
        SELECT id
        FROM attendance_logs
        WHERE shop_id = ${req.shopId}
          AND user_id = ${targetUserId}
          AND work_date = ${workDate}::date
          AND deleted_at IS NULL
        LIMIT 1
      `;

      if (existing.length > 0) {
        return res.status(409).json({
          message: viaKiosk
            ? "Worker has already clocked in for today at this shop"
            : "You have already clocked in for today at this shop",
        });
      }

      const insertStmt = sql`
        INSERT INTO attendance_logs (
          shop_id, user_id, work_date, time_in, time_out,
          break_minutes, day_fraction, ot_hours, source, notes, edited_by, updated_at
        )
        VALUES (
          ${req.shopId},
          ${targetUserId},
          ${workDate}::date,
          ${clockInIso}::timestamp,
          NULL,
          0,
          1.00,
          0.00,
          'worker',
          ${notes},
          NULL,
          NOW()
        )
        RETURNING
          id,
          shop_id,
          user_id,
          work_date::text AS work_date,
          time_in,
          time_out,
          break_minutes,
          day_fraction,
          ot_hours,
          fold_share_override,
          source,
          notes,
          edited_by,
          created_at,
          updated_at
      `;

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.attendanceLogged,
        shop_id: req.shopId,
        entity_type: "attendance_log",
        entity_id: null,
        entity_label: `${targetUsername}:${workDate}`,
        changes: {
          user_id: targetUserId,
          work_date: workDate,
          time_in: clockInIso,
          source: "worker",
          via_kiosk: viaKiosk,
        },
      });

      const [insertedRows] = await sql.transaction([insertStmt, auditStmt]);
      const inserted = insertedRows?.[0];

      res.status(201).json({
        attendance: formatAttendanceRow({
          ...inserted,
          username: targetUsername,
          full_name: targetFullName,
        }),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      if (error?.code === "23505") {
        return res.status(409).json({
          message: hasExplicitUser
            ? "Worker has already clocked in for today at this shop"
            : "You have already clocked in for today at this shop",
        });
      }
      console.error("Error clocking in", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * POST /api/attendance/clock-out
   * Closes the worker's latest open shift in `req.shopId` and computes
   * `day_fraction` & `ot_hours` from their shop pay profile.
   * Accepts optional `user_id` for the shop-phone Time Clock kiosk.
   */
  const clockOut = async (req, res) => {
    try {
      const breakMinutes = validateBreakMinutes(req.body?.break_minutes, {
        defaultZero: true,
      });
      const hasNotes = req.body?.notes !== undefined;
      const nextNotesInput = hasNotes
        ? validateNotes(req.body.notes)
        : undefined;

      const resolved = await resolveClockTargetUser(req, { mode: "clock-out" });
      if (resolved.errorStatus) {
        return res.status(resolved.errorStatus).json({
          message: resolved.errorMessage,
        });
      }
      const { userId: targetUserId, username: targetUsername, full_name: targetFullName, viaKiosk } = resolved;

      const openShiftRows = await sql`
        SELECT
          id,
          shop_id,
          user_id,
          work_date::text AS work_date,
          time_in,
          time_out,
          break_minutes,
          day_fraction,
          ot_hours,
          fold_share_override,
          source,
          notes,
          edited_by,
          created_at,
          updated_at
        FROM attendance_logs
        WHERE shop_id = ${req.shopId}
          AND user_id = ${targetUserId}
          AND time_in IS NOT NULL
          AND time_out IS NULL
          AND deleted_at IS NULL
        ORDER BY work_date DESC, id DESC
        LIMIT 1
      `;

      const openShift = openShiftRows[0];
      if (!openShift) {
        return res.status(404).json({
          message: "No open shift found to clock out from",
        });
      }

      const profile = await fetchPayProfile(req.shopId, targetUserId);
      const clockOutTime = toUtcDate(now()) ?? new Date();
      const clockOutIso = clockOutTime.toISOString();

      const suggestion = computeShiftSuggestion({
        time_in: openShift.time_in,
        time_out: clockOutTime,
        break_minutes: breakMinutes,
        standard_shift_hours: profile.standard_shift_hours,
        half_day_threshold_hours: profile.half_day_threshold_hours,
      });

      const nextNotes = hasNotes ? nextNotesInput : (openShift.notes ?? null);

      const updateStmt = sql`
        UPDATE attendance_logs
        SET
          time_out = ${clockOutIso}::timestamp,
          break_minutes = ${breakMinutes},
          day_fraction = ${suggestion.day_fraction},
          ot_hours = ${suggestion.ot_hours},
          notes = ${nextNotes},
          updated_at = NOW()
        WHERE id = ${openShift.id}
          AND shop_id = ${req.shopId}
          AND user_id = ${targetUserId}
          AND time_out IS NULL
          AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          user_id,
          work_date::text AS work_date,
          time_in,
          time_out,
          break_minutes,
          day_fraction,
          ot_hours,
          fold_share_override,
          source,
          notes,
          edited_by,
          created_at,
          updated_at
      `;

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.attendanceUpdated,
        shop_id: req.shopId,
        entity_type: "attendance_log",
        entity_id: openShift.id,
        entity_label: `${targetUsername}:${String(openShift.work_date).slice(0, 10)}`,
        changes: {
          user_id: targetUserId,
          time_out: clockOutIso,
          break_minutes: breakMinutes,
          day_fraction: suggestion.day_fraction,
          ot_hours: suggestion.ot_hours,
          via_kiosk: viaKiosk,
        },
      });

      const [updatedRows] = await sql.transaction([updateStmt, auditStmt]);
      const updated = updatedRows?.[0];
      if (!updated) {
        return res.status(409).json({
          message: "Shift is already closed",
        });
      }

      res.status(200).json({
        attendance: formatAttendanceRow({
          ...updated,
          username: targetUsername,
          full_name: targetFullName,
        }),
        suggestion,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error clocking out", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * GET /api/attendance?from=&to=&user_id=&scope=shop|all&shop_id=
   * Manager+ attendance roster with shop-wide daily fold-split calculation.
   * Supports `scope=all` across accessible shops for calendar views.
   */
  const listAttendance = async (req, res) => {
    try {
      const { from, to } = parseDateRange(
        { from: req.query?.from, to: req.query?.to },
        { shopTimezone, now }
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

      let filterUserId = null;
      if (req.query?.user_id !== undefined && req.query.user_id !== "") {
        filterUserId = parsePositiveIntId(req.query.user_id);
        if (!filterUserId) {
          return res.status(400).json({
            message: "user_id must be a valid positive integer",
          });
        }
      }

      const isSingleActiveShopFastPath =
        scope === "shop" &&
        (requestedShopId === null || requestedShopId === Number(req.shopId));

      if (isSingleActiveShopFastPath) {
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

        // Fetch ALL non-deleted shop logs in [from, to] before filtering by user_id
        // or manager scope so shop-wide `on_duty_count` is always exact.
        const allShopLogRows = await sql`
          SELECT
            a.id,
            a.shop_id,
            s.name AS shop_name,
            a.user_id,
            u.username,
            u.full_name,
            a.work_date::text AS work_date,
            a.time_in,
            a.time_out,
            a.break_minutes,
            a.day_fraction,
            a.ot_hours,
            a.fold_share_override,
            a.commission_overrides,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'commission_type_id', wcr.commission_type_id,
                    'code', ct.code,
                    'rate', CASE WHEN wcr.rate IS NULL THEN NULL ELSE wcr.rate::float8 END,
                    'is_enabled', wcr.is_enabled
                  )
                )
                FROM worker_commission_rates wcr
                JOIN commission_types ct
                  ON ct.id = wcr.commission_type_id AND ct.deleted_at IS NULL
                WHERE wcr.shop_id = a.shop_id
                  AND wcr.user_id = a.user_id
              ),
              '[]'::json
            ) AS worker_commission_rates,
            a.source,
            a.notes,
            a.edited_by,
            a.created_at,
            a.updated_at
          FROM attendance_logs a
          JOIN users u
            ON u.id = a.user_id
          LEFT JOIN shops s
            ON s.id = a.shop_id
          WHERE a.shop_id = ${req.shopId}
            AND a.work_date >= ${from}::date
            AND a.work_date <= ${to}::date
            AND a.deleted_at IS NULL
          ORDER BY a.work_date DESC, u.full_name ASC, a.id DESC
        `;

        const commissionTypeRows = await sql`
          SELECT
            ct.id,
            ct.code,
            ct.name,
            ct.unit_label,
            ct.default_rate,
            ct.split_mode,
            ct.calc_mode,
            ct.is_active,
            ct.sort_order,
            CASE
              WHEN ct.calc_mode = 'fixed_amount' THEN COALESCE(
                (
                  SELECT json_agg(
                    json_build_object(
                      'item_name', inv.item_name,
                      'commission_amount', inv.commission_amount::float8
                    )
                  )
                  FROM inventory inv
                  WHERE inv.shop_id = ct.shop_id
                    AND inv.deleted_at IS NULL
                    AND inv.commission_enabled = TRUE
                    AND inv.commission_amount > 0
                ),
                '[]'::json
              )
              ELSE '[]'::json
            END AS item_commissions
          FROM commission_types ct
          WHERE ct.shop_id = ${req.shopId}
            AND ct.deleted_at IS NULL
            AND ct.is_active = TRUE
          ORDER BY ct.sort_order ASC, ct.id ASC
        `;
        const itemCommissionMap = new Map();
        const activeCommissionTypes = commissionTypeRows.map((ct) => {
          for (const ic of parseJsonArray(ct.item_commissions)) {
            const amt = Number(ic?.commission_amount);
            if (ic?.item_name && Number.isFinite(amt) && amt > 0) {
              itemCommissionMap.set(String(ic.item_name), amt);
            }
          }
          return {
            id: Number(ct.id),
            code: String(ct.code),
            name: String(ct.name),
            unit_label: ct.unit_label ?? "unit",
            default_rate: round2Comm(Number(ct.default_rate ?? 0)),
            split_mode: ct.split_mode ?? "even_on_duty",
            calc_mode: ct.calc_mode ?? "per_unit_rate",
            is_active: true,
            sort_order: Number(ct.sort_order ?? 0),
          };
        });

        const useMultiComm = activeCommissionTypes.length > 0;
        const {
          onDutyCountByKey: onDutyCountByDate,
          overriddenFoldsByKey: overriddenFoldsByDate,
          nonOverriddenFoldsOnDutyByKey: nonOverriddenFoldsOnDutyByDate,
          eligibleOnDutyByKeyCode: eligibleOnDutyByDateByCode,
          eligibleFractionByKeyCode: eligibleFractionByDateByCode,
          overriddenUnitsByKeyCode: overriddenUnitsByDateByCode,
          nonOverriddenOnDutyByKeyCode: nonOverriddenOnDutyByDateByCode,
          nonOverriddenFractionByKeyCode: nonOverriddenFractionByDateByCode,
        } = buildDailyCommissionPools(allShopLogRows, activeCommissionTypes, {
          getGroupKey: (row) => String(row.work_date).slice(0, 10),
          getDisabledCodes: (row) =>
            parseJsonArray(row.worker_commission_rates)
              .filter((r) => r && r.is_enabled === false)
              .map((r) => String(r.code)),
        });

        const serviceRows = await sql`
          SELECT
            s.service_name,
            s.fold_count,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'code', ct.code,
                    'units_per_qty', sc.units_per_qty::float8
                  )
                )
                FROM service_commissions sc
                JOIN commission_types ct
                  ON ct.id = sc.commission_type_id
                  AND ct.deleted_at IS NULL
                  AND ct.is_active = TRUE
                WHERE sc.service_id = s.id
                  AND sc.shop_id = s.shop_id
                  AND sc.is_enabled = TRUE
              ),
              '[]'::json
            ) AS commissions
          FROM services s
          WHERE s.shop_id = ${req.shopId}
            AND s.deleted_at IS NULL
        `;

        const serviceFoldMap = new Map();
        const serviceCommissionMap = new Map();
        let hasFoldServices = false;
        let hasCommissionServices = false;
        for (const s of serviceRows) {
          const count = Number(s.fold_count) || 0;
          if (count > 0) hasFoldServices = true;
          serviceFoldMap.set(s.service_name, count);

          const commList = parseJsonArray(s.commissions);
          if (commList.length > 0 || count > 0) {
            const cMap = new Map();
            if (count > 0) cMap.set("fold", count);
            for (const c of commList) {
              const u = Number(c?.units_per_qty);
              if (c?.code && Number.isFinite(u) && u > 0) {
                cMap.set(String(c.code), u);
                hasCommissionServices = true;
              }
            }
            if (cMap.size > 0) {
              serviceCommissionMap.set(s.service_name, cMap);
            }
          }
        }

        const openSaleRows = await sql`
          SELECT
            TO_CHAR((created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date, 'YYYY-MM-DD') AS work_date,
            items
          FROM open_sales
          WHERE shop_id = ${req.shopId}
            AND deleted_at IS NULL
            AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date >= ${from}::date
            AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date <= ${to}::date
        `;

        const closedSaleRows = await sql`
          SELECT
            TO_CHAR((created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date, 'YYYY-MM-DD') AS work_date,
            items
          FROM closed_sales
          WHERE shop_id = ${req.shopId}
            AND deleted_at IS NULL
            AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date >= ${from}::date
            AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date <= ${to}::date
        `;

        const allSalesRows = [...openSaleRows, ...closedSaleRows];
        const foldsByDate = computeSaleFolds(allSalesRows, serviceFoldMap);
        const hasItemCommissions = itemCommissionMap.size > 0;
        const commUnitsByDate = useMultiComm
          ? computeSaleCommissions(
              allSalesRows,
              serviceCommissionMap,
              activeCommissionTypes,
              itemCommissionMap
            )
          : new Map();

        const daily_folds = {};
        const daily_commissions = {};
        const allDates = new Set([
          ...onDutyCountByDate.keys(),
          ...foldsByDate.keys(),
          ...commUnitsByDate.keys(),
        ]);
        for (const workDate of [...allDates].sort()) {
          const shopDayFolds = foldsByDate.get(workDate) ?? 0;
          const onDutyCount = onDutyCountByDate.get(workDate) ?? 0;
          const nonOverriddenFoldsCount =
            nonOverriddenFoldsOnDutyByDate.get(workDate) ?? 0;
          const split = computeDailyFoldSplit({
            shopDayFolds,
            onDutyCount,
            dayFraction: onDutyCount > 0 ? 1 : 0,
            foldShareOverride: null,
            overriddenFoldsSum:
              nonOverriddenFoldsCount > 0
                ? (overriddenFoldsByDate.get(workDate) ?? 0)
                : 0,
            nonOverriddenOnDutyCount:
              nonOverriddenFoldsCount > 0 ? nonOverriddenFoldsCount : onDutyCount,
          });
          daily_folds[workDate] = {
            work_date: workDate,
            shop_day_folds: split.shop_day_folds,
            on_duty_count: split.on_duty_count,
            auto_fold_share: split.auto_fold_share,
          };

          if (useMultiComm) {
            const shopUnits = commUnitsByDate.get(workDate);
            const countMap = eligibleOnDutyByDateByCode.get(workDate);
            const dayItems = activeCommissionTypes.map((ct) => {
              const totalUnits = round2Comm(shopUnits?.get(ct.code) ?? 0);
              const eligCount = countMap?.get(ct.code) ?? 0;
              return {
                commission_type_id: ct.id,
                code: ct.code,
                name: ct.name,
                unit_label: ct.unit_label,
                split_mode: ct.split_mode,
                calc_mode: ct.calc_mode,
                shop_day_units: totalUnits,
                eligible_count: eligCount,
              };
            });
            daily_commissions[workDate] = dayItems;
          }
        }

        const visibleRows = allShopLogRows.filter((row) => {
          const uid = Number(row.user_id);
          if (!workerIdSet.has(uid)) return false;
          if (filterUserId !== null && uid !== filterUserId) return false;
          return true;
        });

        const logs = visibleRows.map((row) => {
          const base = formatAttendanceRow(row);
          if (useMultiComm) {
            const resolvedRates = resolveEffectiveWorkerRates(
              activeCommissionTypes,
              parseJsonArray(row.worker_commission_rates)
            );
            const ratesByCode = new Map(resolvedRates.map((r) => [r.code, r]));
            const multi = computeDailyCommissionSplits({
              activeTypes: activeCommissionTypes,
              shopDayUnitsByCode: commUnitsByDate.get(base.work_date),
              eligibleOnDutyByCode: eligibleOnDutyByDateByCode.get(base.work_date),
              eligibleDayFractionSumByCode: eligibleFractionByDateByCode.get(base.work_date),
              overriddenUnitsByCode: overriddenUnitsByDateByCode.get(base.work_date),
              nonOverriddenOnDutyByCode: nonOverriddenOnDutyByDateByCode.get(base.work_date),
              nonOverriddenDayFractionSumByCode: nonOverriddenFractionByDateByCode.get(base.work_date),
              dayFraction: base.day_fraction,
              workerRatesByCode: ratesByCode,
              overrides: base.commission_overrides,
              legacyFoldOverride: base.fold_share_override,
            });
            return {
              ...base,
              shop_day_folds: multi.fold.shop_day_folds,
              on_duty_count: multi.fold.on_duty_count,
              auto_fold_share: multi.fold.auto_fold_share,
              effective_fold_share: multi.fold.effective_fold_share,
              commissions: multi.commissions,
              total_commission: multi.total_commission,
            };
          }
          const split = computeDailyFoldSplit({
            shopDayFolds: foldsByDate.get(base.work_date) ?? 0,
            onDutyCount: onDutyCountByDate.get(base.work_date) ?? 0,
            dayFraction: base.day_fraction,
            foldShareOverride: base.fold_share_override,
            overriddenFoldsSum: overriddenFoldsByDate.get(base.work_date) ?? 0,
            nonOverriddenOnDutyCount:
              nonOverriddenFoldsOnDutyByDate.get(base.work_date) ?? 0,
          });
          return {
            ...base,
            ...split,
          };
        });

        return res.status(200).json({
          from,
          to,
          scope: "shop",
          has_fold_services: hasFoldServices,
          has_commission_services:
            hasCommissionServices || hasFoldServices || hasItemCommissions,
          commission_types: activeCommissionTypes,
          workers,
          daily_folds,
          daily_commissions,
          logs,
        });
      }

      // Multi-shop (`scope=all`) or explicit different `shop_id` path
      const allowedShops = await resolveAccessibleShops(req);
      let targetShopIds;
      if (requestedShopId !== null) {
        if (!allowedShops.some((shop) => shop.id === requestedShopId)) {
          return res.status(403).json({
            message: "You do not have access to this shop",
          });
        }
        targetShopIds = [requestedShopId];
      } else {
        targetShopIds = allowedShops.map((shop) => shop.id);
      }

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

      if (targetShopIds.length === 0) {
        return res.status(200).json({
          from,
          to,
          scope,
          shops: allowedShops,
          has_fold_services: false,
          workers,
          daily_folds: {},
          daily_folds_by_shop: {},
          logs: [],
        });
      }

      const allShopLogRows = await sql`
        SELECT
          a.id,
          a.shop_id,
          s.name AS shop_name,
          a.user_id,
          u.username,
          u.full_name,
          a.work_date::text AS work_date,
          a.time_in,
          a.time_out,
          a.break_minutes,
          a.day_fraction,
          a.ot_hours,
          a.fold_share_override,
          a.commission_overrides,
          COALESCE(
            (
              SELECT json_agg(
                json_build_object(
                  'commission_type_id', wcr.commission_type_id,
                  'code', ct.code,
                  'rate', CASE WHEN wcr.rate IS NULL THEN NULL ELSE wcr.rate::float8 END,
                  'is_enabled', wcr.is_enabled
                )
              )
              FROM worker_commission_rates wcr
              JOIN commission_types ct
                ON ct.id = wcr.commission_type_id AND ct.deleted_at IS NULL
              WHERE wcr.shop_id = a.shop_id
                AND wcr.user_id = a.user_id
            ),
            '[]'::json
          ) AS worker_commission_rates,
          a.source,
          a.notes,
          a.edited_by,
          a.created_at,
          a.updated_at
        FROM attendance_logs a
        JOIN users u
          ON u.id = a.user_id
        LEFT JOIN shops s
          ON s.id = a.shop_id
        WHERE a.shop_id = ANY(${targetShopIds}::int[])
          AND a.work_date >= ${from}::date
          AND a.work_date <= ${to}::date
          AND a.deleted_at IS NULL
        ORDER BY a.work_date DESC, s.name ASC, u.full_name ASC, a.id DESC
      `;

      const commissionTypeRows = await sql`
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
          CASE
            WHEN ct.calc_mode = 'fixed_amount' THEN COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'item_name', inv.item_name,
                    'commission_amount', inv.commission_amount::float8
                  )
                )
                FROM inventory inv
                WHERE inv.shop_id = ct.shop_id
                  AND inv.deleted_at IS NULL
                  AND inv.commission_enabled = TRUE
                  AND inv.commission_amount > 0
              ),
              '[]'::json
            )
            ELSE '[]'::json
          END AS item_commissions
        FROM commission_types ct
        WHERE ct.shop_id = ANY(${targetShopIds}::int[])
          AND ct.deleted_at IS NULL
          AND ct.is_active = TRUE
        ORDER BY ct.sort_order ASC, ct.id ASC
      `;

      const activeTypesByShop = new Map();
      const itemCommissionMapByShop = new Map();
      let hasItemCommissionsAny = false;
      for (const ct of commissionTypeRows) {
        const sid = Number(ct.shop_id);
        let list = activeTypesByShop.get(sid);
        if (!list) {
          list = [];
          activeTypesByShop.set(sid, list);
        }
        for (const ic of parseJsonArray(ct.item_commissions)) {
          const amt = Number(ic?.commission_amount);
          if (ic?.item_name && Number.isFinite(amt) && amt > 0) {
            let shopItemMap = itemCommissionMapByShop.get(sid);
            if (!shopItemMap) {
              shopItemMap = new Map();
              itemCommissionMapByShop.set(sid, shopItemMap);
            }
            shopItemMap.set(String(ic.item_name), amt);
            hasItemCommissionsAny = true;
          }
        }
        list.push({
          id: Number(ct.id),
          shop_id: sid,
          code: String(ct.code),
          name: String(ct.name),
          unit_label: ct.unit_label ?? "unit",
          default_rate: round2Comm(Number(ct.default_rate ?? 0)),
          split_mode: ct.split_mode ?? "even_on_duty",
          calc_mode: ct.calc_mode ?? "per_unit_rate",
          is_active: true,
          sort_order: Number(ct.sort_order ?? 0),
        });
      }

      const shopDateKeys = new Set();
      for (const row of allShopLogRows) {
        const sid = Number(row.shop_id);
        const workDate = String(row.work_date).slice(0, 10);
        shopDateKeys.add(`${sid}:${workDate}`);
      }
      const {
        onDutyCountByKey: onDutyCountByShopDate,
        overriddenFoldsByKey: overriddenFoldsByShopDate,
        nonOverriddenFoldsOnDutyByKey: nonOverriddenFoldsOnDutyByShopDate,
        eligibleOnDutyByKeyCode: eligibleOnDutyByShopDateCode,
        eligibleFractionByKeyCode: eligibleFractionByShopDateCode,
        overriddenUnitsByKeyCode: overriddenUnitsByShopDateCode,
        nonOverriddenOnDutyByKeyCode: nonOverriddenOnDutyByShopDateCode,
        nonOverriddenFractionByKeyCode: nonOverriddenFractionByShopDateCode,
      } = buildDailyCommissionPools(
        allShopLogRows,
        (row) => activeTypesByShop.get(Number(row.shop_id)) ?? [],
        {
          getGroupKey: (row) =>
            `${Number(row.shop_id)}:${String(row.work_date).slice(0, 10)}`,
          getDisabledCodes: (row) =>
            parseJsonArray(row.worker_commission_rates)
              .filter((r) => r && r.is_enabled === false)
              .map((r) => String(r.code)),
        }
      );

      const serviceRows = await sql`
        SELECT
          s.shop_id,
          s.service_name,
          s.fold_count,
          COALESCE(
            (
              SELECT json_agg(
                json_build_object(
                  'code', ct.code,
                  'units_per_qty', sc.units_per_qty::float8
                )
              )
              FROM service_commissions sc
              JOIN commission_types ct
                ON ct.id = sc.commission_type_id
                AND ct.deleted_at IS NULL
                AND ct.is_active = TRUE
              WHERE sc.service_id = s.id
                AND sc.shop_id = s.shop_id
                AND sc.is_enabled = TRUE
            ),
            '[]'::json
          ) AS commissions
        FROM services s
        WHERE s.shop_id = ANY(${targetShopIds}::int[])
          AND s.deleted_at IS NULL
      `;

      const serviceFoldMapByShop = new Map();
      const serviceCommissionMapByShop = new Map();
      let hasFoldServices = false;
      let hasCommissionServices = false;
      for (const s of serviceRows) {
        const sid = Number(s.shop_id);
        const count = Number(s.fold_count) || 0;
        if (count > 0) hasFoldServices = true;
        let shopMap = serviceFoldMapByShop.get(sid);
        if (!shopMap) {
          shopMap = new Map();
          serviceFoldMapByShop.set(sid, shopMap);
        }
        shopMap.set(s.service_name, count);

        const commList = parseJsonArray(s.commissions);
        if (commList.length > 0 || count > 0) {
          let shopCommMap = serviceCommissionMapByShop.get(sid);
          if (!shopCommMap) {
            shopCommMap = new Map();
            serviceCommissionMapByShop.set(sid, shopCommMap);
          }
          const cMap = new Map();
          if (count > 0) cMap.set("fold", count);
          for (const c of commList) {
            const u = Number(c?.units_per_qty);
            if (c?.code && Number.isFinite(u) && u > 0) {
              cMap.set(String(c.code), u);
              hasCommissionServices = true;
            }
          }
          if (cMap.size > 0) shopCommMap.set(s.service_name, cMap);
        }
      }

      const openSaleRows = await sql`
        SELECT
          shop_id,
          TO_CHAR((created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date, 'YYYY-MM-DD') AS work_date,
          items
        FROM open_sales
        WHERE shop_id = ANY(${targetShopIds}::int[])
          AND deleted_at IS NULL
          AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date >= ${from}::date
          AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date <= ${to}::date
      `;

      const closedSaleRows = await sql`
        SELECT
          shop_id,
          TO_CHAR((created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date, 'YYYY-MM-DD') AS work_date,
          items
        FROM closed_sales
        WHERE shop_id = ANY(${targetShopIds}::int[])
          AND deleted_at IS NULL
          AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date >= ${from}::date
          AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date <= ${to}::date
      `;

      const salesByShop = new Map();
      for (const row of [...openSaleRows, ...closedSaleRows]) {
        const sid = Number(row.shop_id);
        let list = salesByShop.get(sid);
        if (!list) {
          list = [];
          salesByShop.set(sid, list);
        }
        list.push(row);
      }

      const foldsByShopDate = new Map();
      const commUnitsByShopDate = new Map();
      for (const [sid, shopSales] of salesByShop.entries()) {
        const shopFolds = computeSaleFolds(
          shopSales,
          serviceFoldMapByShop.get(sid) ?? new Map()
        );
        for (const [workDate, totalFolds] of shopFolds.entries()) {
          const key = `${sid}:${workDate}`;
          foldsByShopDate.set(key, totalFolds);
          shopDateKeys.add(key);
        }
        const shopTypes = activeTypesByShop.get(sid) ?? [];
        if (shopTypes.length > 0) {
          const shopComms = computeSaleCommissions(
            shopSales,
            serviceCommissionMapByShop.get(sid) ?? new Map(),
            shopTypes,
            itemCommissionMapByShop.get(sid) ?? new Map()
          );
          for (const [workDate, codeMap] of shopComms.entries()) {
            const key = `${sid}:${workDate}`;
            commUnitsByShopDate.set(key, codeMap);
            shopDateKeys.add(key);
          }
        }
      }

      const daily_folds_by_shop = {};
      const dateTotals = new Map();
      for (const key of [...shopDateKeys].sort()) {
        const [sidStr, workDate] = key.split(":");
        const sid = Number(sidStr);
        const shopDayFolds = foldsByShopDate.get(key) ?? 0;
        const onDutyCount = onDutyCountByShopDate.get(key) ?? 0;
        const nonOverriddenFoldsCount =
          nonOverriddenFoldsOnDutyByShopDate.get(key) ?? 0;
        const split = computeDailyFoldSplit({
          shopDayFolds,
          onDutyCount,
          dayFraction: onDutyCount > 0 ? 1 : 0,
          foldShareOverride: null,
          overriddenFoldsSum:
            nonOverriddenFoldsCount > 0
              ? (overriddenFoldsByShopDate.get(key) ?? 0)
              : 0,
          nonOverriddenOnDutyCount:
            nonOverriddenFoldsCount > 0 ? nonOverriddenFoldsCount : onDutyCount,
        });
        daily_folds_by_shop[key] = {
          shop_id: sid,
          work_date: workDate,
          shop_day_folds: split.shop_day_folds,
          on_duty_count: split.on_duty_count,
          auto_fold_share: split.auto_fold_share,
        };

        const prev = dateTotals.get(workDate) ?? {
          work_date: workDate,
          shop_day_folds: 0,
          on_duty_count: 0,
          auto_fold_share: split.auto_fold_share,
        };
        dateTotals.set(workDate, {
          work_date: workDate,
          shop_day_folds:
            Math.round((prev.shop_day_folds + split.shop_day_folds) * 100) /
            100,
          on_duty_count: prev.on_duty_count + split.on_duty_count,
          auto_fold_share:
            targetShopIds.length === 1 ? split.auto_fold_share : null,
        });
      }

      const daily_folds = {};
      for (const workDate of [...dateTotals.keys()].sort()) {
        daily_folds[workDate] = dateTotals.get(workDate);
      }

      const visibleRows = allShopLogRows.filter((row) => {
        const uid = Number(row.user_id);
        if (!workerIdSet.has(uid)) return false;
        if (filterUserId !== null && uid !== filterUserId) return false;
        return true;
      });

      const logs = visibleRows.map((row) => {
        const base = formatAttendanceRow(row);
        const key = `${base.shop_id}:${base.work_date}`;
        const shopTypes = activeTypesByShop.get(base.shop_id) ?? [];
        if (shopTypes.length > 0) {
          const resolvedRates = resolveEffectiveWorkerRates(
            shopTypes,
            parseJsonArray(row.worker_commission_rates)
          );
          const ratesByCode = new Map(resolvedRates.map((r) => [r.code, r]));
          const multi = computeDailyCommissionSplits({
            activeTypes: shopTypes,
            shopDayUnitsByCode: commUnitsByShopDate.get(key),
            eligibleOnDutyByCode: eligibleOnDutyByShopDateCode.get(key),
            eligibleDayFractionSumByCode: eligibleFractionByShopDateCode.get(key),
            overriddenUnitsByCode: overriddenUnitsByShopDateCode.get(key),
            nonOverriddenOnDutyByCode: nonOverriddenOnDutyByShopDateCode.get(key),
            nonOverriddenDayFractionSumByCode:
              nonOverriddenFractionByShopDateCode.get(key),
            dayFraction: base.day_fraction,
            workerRatesByCode: ratesByCode,
            overrides: base.commission_overrides,
            legacyFoldOverride: base.fold_share_override,
          });
          return {
            ...base,
            shop_day_folds: multi.fold.shop_day_folds,
            on_duty_count: multi.fold.on_duty_count,
            auto_fold_share: multi.fold.auto_fold_share,
            effective_fold_share: multi.fold.effective_fold_share,
            commissions: multi.commissions,
            total_commission: multi.total_commission,
          };
        }
        const split = computeDailyFoldSplit({
          shopDayFolds: foldsByShopDate.get(key) ?? 0,
          onDutyCount: onDutyCountByShopDate.get(key) ?? 0,
          dayFraction: base.day_fraction,
          foldShareOverride: base.fold_share_override,
          overriddenFoldsSum: overriddenFoldsByShopDate.get(key) ?? 0,
          nonOverriddenOnDutyCount:
            nonOverriddenFoldsOnDutyByShopDate.get(key) ?? 0,
        });
        return {
          ...base,
          ...split,
        };
      });

      return res.status(200).json({
        from,
        to,
        scope,
        shops: allowedShops,
        has_fold_services: hasFoldServices,
        has_commission_services:
          hasCommissionServices || hasFoldServices || hasItemCommissionsAny,
        commission_types: activeTypesByShop.get(Number(req.shopId)) ?? [],
        workers,
        daily_folds,
        daily_folds_by_shop,
        logs,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error listing attendance logs", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * POST /api/attendance
   * Manager+ creates an attendance entry for a worker in scope.
   */
  const createAttendance = async (req, res) => {
    try {
      const parsed = validateManagerAttendanceCreate(req.body, {
        shopTimezone,
      });

      const targetShop = await resolveTargetShopId(req, parsed.shop_id);
      if (targetShop.errorStatus) {
        return res.status(targetShop.errorStatus).json({
          message: targetShop.errorMessage,
        });
      }
      const targetShopId = targetShop.shopId;

      const targetRows = await sql`
        SELECT id, username, full_name, role, is_active, manager_id
        FROM users
        WHERE id = ${parsed.user_id}
        LIMIT 1
      `;

      const target = targetRows[0];
      if (!target) {
        return res.status(404).json({ message: "Worker not found" });
      }
      if (target.role !== "worker") {
        return res.status(403).json({
          message: "Attendance can only be logged for worker accounts",
        });
      }
      if (!target.is_active) {
        return res.status(400).json({
          message: "Cannot log attendance for an inactive worker",
        });
      }
      if (!canActorManageWorker(req.user, target)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }

      const duplicate = await sql`
        SELECT id
        FROM attendance_logs
        WHERE shop_id = ${targetShopId}
          AND user_id = ${parsed.user_id}
          AND work_date = ${parsed.work_date}::date
          AND deleted_at IS NULL
        LIMIT 1
      `;
      if (duplicate.length > 0) {
        return res.status(409).json({
          message:
            "An active attendance log already exists for this worker on that date",
        });
      }

      let finalDayFraction = parsed.day_fraction;
      let finalOtHours = parsed.ot_hours;

      if (
        parsed.time_in &&
        parsed.time_out &&
        (finalDayFraction === undefined ||
          finalOtHours === undefined ||
          parsed.auto_compute)
      ) {
        const profile = await fetchPayProfile(targetShopId, parsed.user_id);
        const suggestion = computeShiftSuggestion({
          time_in: parsed.time_in,
          time_out: parsed.time_out,
          break_minutes: parsed.break_minutes,
          standard_shift_hours: profile.standard_shift_hours,
          half_day_threshold_hours: profile.half_day_threshold_hours,
        });
        if (finalDayFraction === undefined) {
          finalDayFraction = suggestion.day_fraction;
        }
        if (finalOtHours === undefined) {
          finalOtHours = suggestion.ot_hours;
        }
      }

      if (finalDayFraction === undefined) finalDayFraction = 1;
      if (finalOtHours === undefined) finalOtHours = 0;

      const insertStmt = sql`
        INSERT INTO attendance_logs (
          shop_id, user_id, work_date, time_in, time_out,
          break_minutes, day_fraction, ot_hours, fold_share_override,
          commission_overrides, source, notes, edited_by, updated_at
        )
        VALUES (
          ${targetShopId},
          ${parsed.user_id},
          ${parsed.work_date}::date,
          ${parsed.time_in}::timestamp,
          ${parsed.time_out}::timestamp,
          ${parsed.break_minutes},
          ${finalDayFraction},
          ${finalOtHours},
          ${parsed.fold_share_override},
          ${JSON.stringify(parsed.commission_overrides ?? {})}::jsonb,
          'manager',
          ${parsed.notes},
          ${req.user?.id ?? null},
          NOW()
        )
        RETURNING
          id,
          shop_id,
          user_id,
          work_date::text AS work_date,
          time_in,
          time_out,
          break_minutes,
          day_fraction,
          ot_hours,
          fold_share_override,
          commission_overrides,
          source,
          notes,
          edited_by,
          created_at,
          updated_at
      `;

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.attendanceLogged,
        shop_id: targetShopId,
        entity_type: "attendance_log",
        entity_id: null,
        entity_label: `${target.username}:${parsed.work_date}`,
        changes: {
          user_id: parsed.user_id,
          work_date: parsed.work_date,
          day_fraction: finalDayFraction,
          ot_hours: finalOtHours,
          fold_share_override: parsed.fold_share_override,
          source: "manager",
        },
      });

      const [insertedRows] = await sql.transaction([insertStmt, auditStmt]);
      const inserted = insertedRows?.[0];

      res.status(201).json({
        attendance: formatAttendanceRow({
          ...inserted,
          shop_name: targetShop.shopName ?? null,
          username: target.username,
          full_name: target.full_name,
        }),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      if (error?.code === "23505") {
        return res.status(409).json({
          message:
            "An active attendance log already exists for this worker on that date",
        });
      }
      console.error("Error creating attendance log", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * PUT /api/attendance/:id
   * Manager+ updates an active attendance log in `req.shopId`.
   */
  const updateAttendance = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid attendance log id" });
      }

      const {
        patch,
        hasExplicitDayFraction,
        hasExplicitOtHours,
        auto_compute,
      } = validateManagerAttendanceUpdate(req.body);

      const targetShop = await resolveTargetShopId(
        req,
        req.body?.shop_id ?? req.query?.shop_id
      );
      if (targetShop.errorStatus) {
        return res.status(targetShop.errorStatus).json({
          message: targetShop.errorMessage,
        });
      }
      const targetShopId = targetShop.shopId;

      const existingRows = await sql`
        SELECT
          a.id,
          a.shop_id,
          a.user_id,
          a.work_date::text AS work_date,
          a.time_in,
          a.time_out,
          a.break_minutes,
          a.day_fraction,
          a.ot_hours,
          a.fold_share_override,
          a.commission_overrides,
          a.source,
          a.notes,
          a.edited_by,
          a.created_at,
          a.updated_at,
          u.username,
          u.full_name,
          u.role,
          u.is_active,
          u.manager_id
        FROM attendance_logs a
        JOIN users u
          ON u.id = a.user_id
        WHERE a.id = ${id}
          AND a.shop_id = ${targetShopId}
          AND a.deleted_at IS NULL
        LIMIT 1
      `;

      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ message: "Attendance log not found" });
      }
      if (existing.role !== "worker") {
        return res.status(403).json({
          message: "Attendance can only be managed for worker accounts",
        });
      }
      if (!existing.is_active) {
        return res.status(400).json({
          message: "Cannot update attendance for an inactive worker",
        });
      }
      if (!canActorManageWorker(req.user, existing)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }

      const nextWorkDate =
        patch.work_date !== undefined
          ? patch.work_date
          : String(existing.work_date).slice(0, 10);
      const nextTimeIn =
        patch.time_in !== undefined ? patch.time_in : toUtcIso(existing.time_in);
      const nextTimeOut =
        patch.time_out !== undefined
          ? patch.time_out
          : toUtcIso(existing.time_out);
      const nextBreakMinutes =
        patch.break_minutes !== undefined
          ? patch.break_minutes
          : Number(existing.break_minutes ?? 0);

      if (
        nextTimeIn &&
        nextTimeOut &&
        new Date(nextTimeOut).getTime() < new Date(nextTimeIn).getTime()
      ) {
        return res
          .status(400)
          .json({ message: "time_out must be on or after time_in" });
      }

      const timesOrBreakUpdated =
        patch.time_in !== undefined ||
        patch.time_out !== undefined ||
        patch.break_minutes !== undefined;

      let suggestion = null;
      if (
        nextTimeIn &&
        nextTimeOut &&
        (auto_compute || timesOrBreakUpdated) &&
        (!hasExplicitDayFraction || !hasExplicitOtHours)
      ) {
        const profile = await fetchPayProfile(targetShopId, existing.user_id);
        suggestion = computeShiftSuggestion({
          time_in: nextTimeIn,
          time_out: nextTimeOut,
          break_minutes: nextBreakMinutes,
          standard_shift_hours: profile.standard_shift_hours,
          half_day_threshold_hours: profile.half_day_threshold_hours,
        });
      }

      const nextDayFraction = hasExplicitDayFraction
        ? patch.day_fraction
        : suggestion
          ? suggestion.day_fraction
          : Number(existing.day_fraction);

      const nextOtHours = hasExplicitOtHours
        ? patch.ot_hours
        : suggestion
          ? suggestion.ot_hours
          : Number(existing.ot_hours);

      const nextFoldShareOverride =
        patch.fold_share_override !== undefined
          ? patch.fold_share_override
          : existing.fold_share_override === null ||
              existing.fold_share_override === undefined
            ? null
            : Number(existing.fold_share_override);

      const nextCommissionOverrides =
        patch.commission_overrides !== undefined
          ? { ...patch.commission_overrides }
          : { ...parseJsonObject(existing.commission_overrides) };
      if (patch.fold_share_override !== undefined) {
        if (nextFoldShareOverride === null) {
          delete nextCommissionOverrides.fold;
        } else {
          nextCommissionOverrides.fold = nextFoldShareOverride;
        }
      }

      const nextNotes =
        patch.notes !== undefined ? patch.notes : (existing.notes ?? null);

      const updateStmt = sql`
        UPDATE attendance_logs
        SET
          work_date = ${nextWorkDate}::date,
          time_in = ${nextTimeIn}::timestamp,
          time_out = ${nextTimeOut}::timestamp,
          break_minutes = ${nextBreakMinutes},
          day_fraction = ${nextDayFraction},
          ot_hours = ${nextOtHours},
          fold_share_override = ${nextFoldShareOverride},
          commission_overrides = ${JSON.stringify(nextCommissionOverrides)}::jsonb,
          notes = ${nextNotes},
          edited_by = ${req.user?.id ?? null},
          updated_at = NOW()
        WHERE id = ${id}
          AND shop_id = ${targetShopId}
          AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          user_id,
          work_date::text AS work_date,
          time_in,
          time_out,
          break_minutes,
          day_fraction,
          ot_hours,
          fold_share_override,
          commission_overrides,
          source,
          notes,
          edited_by,
          created_at,
          updated_at
      `;

      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.attendanceUpdated,
        shop_id: targetShopId,
        entity_type: "attendance_log",
        entity_id: id,
        entity_label: `${existing.username}:${nextWorkDate}`,
        changes: {
          work_date: nextWorkDate,
          day_fraction: nextDayFraction,
          ot_hours: nextOtHours,
          fold_share_override: nextFoldShareOverride,
        },
      });

      const [updatedRows] = await sql.transaction([updateStmt, auditStmt]);
      const updated = updatedRows?.[0];
      if (!updated) {
        return res.status(404).json({ message: "Attendance log not found" });
      }

      res.status(200).json({
        attendance: formatAttendanceRow({
          ...updated,
          shop_name: targetShop.shopName ?? null,
          username: existing.username,
          full_name: existing.full_name,
        }),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      if (error?.code === "23505") {
        return res.status(409).json({
          message:
            "An active attendance log already exists for this worker on that date",
        });
      }
      console.error("Error updating attendance log", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * DELETE /api/attendance/:id
   * Manager+ soft-deletes an active attendance log in `req.shopId`.
   */
  const deleteAttendance = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid attendance log id" });
      }

      const reason = normalizeDeleteReason(req.body?.reason);

      const targetShop = await resolveTargetShopId(
        req,
        req.body?.shop_id ?? req.query?.shop_id
      );
      if (targetShop.errorStatus) {
        return res.status(targetShop.errorStatus).json({
          message: targetShop.errorMessage,
        });
      }
      const targetShopId = targetShop.shopId;

      const existingRows = await sql`
        SELECT
          a.id,
          a.shop_id,
          a.user_id,
          a.work_date::text AS work_date,
          u.username,
          u.full_name,
          u.role,
          u.manager_id
        FROM attendance_logs a
        JOIN users u
          ON u.id = a.user_id
        WHERE a.id = ${id}
          AND a.shop_id = ${targetShopId}
          AND a.deleted_at IS NULL
        LIMIT 1
      `;

      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ message: "Attendance log not found" });
      }
      if (existing.role !== "worker") {
        return res.status(403).json({
          message: "Attendance can only be managed for worker accounts",
        });
      }
      if (!canActorManageWorker(req.user, existing)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }

      const deleteStmt = sql`
        UPDATE attendance_logs
        SET
          deleted_at = NOW(),
          deleted_by = ${req.user?.id ?? null},
          delete_reason = ${reason},
          updated_at = NOW()
        WHERE id = ${id}
          AND shop_id = ${targetShopId}
          AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          user_id,
          work_date::text AS work_date,
          time_in,
          time_out,
          break_minutes,
          day_fraction,
          ot_hours,
          fold_share_override,
          source,
          notes,
          edited_by,
          created_at,
          updated_at
      `;

      const workDate = String(existing.work_date).slice(0, 10);
      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.attendanceDeleted,
        shop_id: targetShopId,
        entity_type: "attendance_log",
        entity_id: id,
        entity_label: `${existing.username}:${workDate}`,
        changes: {
          user_id: Number(existing.user_id),
          work_date: workDate,
          reason,
        },
      });

      const [deletedRows] = await sql.transaction([deleteStmt, auditStmt]);
      const deletedRow = deletedRows?.[0];
      if (!deletedRow) {
        return res.status(404).json({ message: "Attendance log not found" });
      }

      res.status(200).json({
        deleted: true,
        id,
        attendance: formatAttendanceRow({
          ...deletedRow,
          username: existing.username,
          full_name: existing.full_name,
        }),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error deleting attendance log", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  return {
    getMyAttendance,
    getTimeClock,
    clockIn,
    clockOut,
    listAttendance,
    createAttendance,
    updateAttendance,
    deleteAttendance,
  };
}

export const {
  getMyAttendance,
  getTimeClock,
  clockIn,
  clockOut,
  listAttendance,
  createAttendance,
  updateAttendance,
  deleteAttendance,
} = makeAttendanceHandlers();
