import { sql as defaultSql } from "../config/db.js";
import { auditQuery as defaultAuditQuery, ACTIONS } from "../utils/audit.js";
import { normalizeDeleteReason } from "../utils/softDelete.js";
import {
  DEFAULT_PAY_PROFILE,
  DEFAULT_SHOP_TIMEZONE,
  canTransitionPayslipStatus,
  computePayslipPreview,
  computeSaleFolds,
  formatAdjustmentRow,
  formatPayslipRow,
  isValidIsoDate,
  parsePositiveIntId,
  round2,
  validateAdjustmentCreate,
  validatePayslipPeriodPayload,
  validatePayslipStatusUpdate,
} from "../utils/payrollCalc.js";
import { toUtcDate } from "../utils/attendance.js";
import { canActorManageWorker } from "../utils/workforce.js";
import {
  buildDailyCommissionPools,
  computeSaleCommissions,
  parseJsonArray,
} from "../utils/commissions.js";

const VALID_SETTLED_FILTERS = new Set(["all", "unsettled", "settled"]);
const VALID_STATUS_FILTERS = new Set(["draft", "finalized", "paid"]);

const formatDateOnly = (value) => {
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
};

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
 * Resolves the shop's active "Salary" expense category or allocates a new one
 * for atomic insertion inside the caller's `sql.transaction([...])`.
 */
export async function resolveOrCreateSalaryCategory(sql, shopId) {
  const existingRows = await sql`
    SELECT id, code, name
    FROM expense_categories
    WHERE shop_id = ${shopId}
      AND deleted_at IS NULL
      AND (LOWER(name) = 'salary' OR code = 'salary')
    ORDER BY CASE WHEN LOWER(name) = 'salary' THEN 0 ELSE 1 END, id ASC
    LIMIT 1
  `;

  if (existingRows[0]) {
    return {
      id: Number(existingRows[0].id),
      name: existingRows[0].name,
      insertQuery: null,
    };
  }

  const allocated = await sql`
    SELECT nextval(pg_get_serial_sequence('expense_categories', 'id'))::int AS id
  `;
  const categoryId = Number(allocated[0]?.id);
  if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
    throw new Error("Failed to allocate expense category id");
  }

  const insertQuery = sql`
    INSERT INTO expense_categories (
      id, shop_id, code, name, sort_order, is_active
    )
    VALUES (
      ${categoryId},
      ${shopId},
      'salary',
      'Salary',
      (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM expense_categories WHERE shop_id = ${shopId} AND deleted_at IS NULL),
      TRUE
    )
    RETURNING id, shop_id, code, name, sort_order, is_active
  `;

  return {
    id: categoryId,
    name: "Salary",
    insertQuery,
  };
}

/**
 * Factory for payroll adjustment and payslip handlers (ADR-004);
 * supports dependency injection in unit tests.
 */
export function makePayrollHandlers({
  sql = defaultSql,
  auditQuery = defaultAuditQuery,
  now = () => new Date(),
  shopTimezone = DEFAULT_SHOP_TIMEZONE,
} = {}) {
  const fetchTargetWorkerForWrite = async (userId) => {
    const rows = await sql`
      SELECT id, username, full_name, role, is_active, manager_id
      FROM users
      WHERE id = ${userId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  };

  const assertCanManageTargetForWrite = (req, res, target, actionLabel) => {
    if (!target) {
      res.status(404).json({ message: "Worker not found" });
      return false;
    }
    if (target.role !== "worker") {
      res.status(403).json({
        message: `${actionLabel} can only be managed for worker accounts`,
      });
      return false;
    }
    if (!target.is_active) {
      res.status(400).json({
        message: `Cannot ${actionLabel.toLowerCase()} for an inactive worker`,
      });
      return false;
    }
    if (!canActorManageWorker(req.user, target)) {
      res.status(403).json({
        message: "You are not assigned to manage this worker",
      });
      return false;
    }
    return true;
  };

  const loadPeriodComputationContext = async ({
    shopId,
    userId,
    periodStart,
    periodEnd,
  }) => {
    const profileRows = await sql`
      SELECT
        wpp.daily_rate,
        wpp.ot_hourly_rate,
        wpp.fold_rate,
        wpp.standard_shift_hours,
        wpp.half_day_threshold_hours,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', ct.id,
                'code', ct.code,
                'name', ct.name,
                'unit_label', ct.unit_label,
                'default_rate', ct.default_rate::float8,
                'split_mode', ct.split_mode,
                'calc_mode', ct.calc_mode,
                'is_active', ct.is_active,
                'sort_order', ct.sort_order
              )
              ORDER BY ct.sort_order ASC, ct.id ASC
            )
            FROM commission_types ct
            WHERE ct.shop_id = ${shopId}
              AND ct.deleted_at IS NULL
              AND ct.is_active = TRUE
          ),
          '[]'::json
        ) AS commission_types,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'item_name', inv.item_name,
                'commission_amount', inv.commission_amount::float8
              )
            )
            FROM inventory inv
            WHERE inv.shop_id = ${shopId}
              AND inv.deleted_at IS NULL
              AND inv.commission_enabled = TRUE
              AND inv.commission_amount > 0
          ),
          '[]'::json
        ) AS item_commissions,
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
            WHERE wcr.shop_id = ${shopId}
              AND wcr.user_id = ${userId}
          ),
          '[]'::json
        ) AS worker_commission_rates
      FROM (SELECT 1) _anchor
      LEFT JOIN worker_pay_profiles wpp
        ON wpp.shop_id = ${shopId} AND wpp.user_id = ${userId}
      LIMIT 1
    `;
    const profileRow = profileRows[0];
    const profile =
      profileRow &&
      (profileRow.daily_rate !== undefined ||
        profileRow.ot_hourly_rate !== undefined ||
        profileRow.fold_rate !== undefined)
        ? {
            daily_rate: profileRow.daily_rate ?? DEFAULT_PAY_PROFILE.daily_rate,
            ot_hourly_rate:
              profileRow.ot_hourly_rate ?? DEFAULT_PAY_PROFILE.ot_hourly_rate,
            fold_rate: profileRow.fold_rate ?? DEFAULT_PAY_PROFILE.fold_rate,
            standard_shift_hours:
              profileRow.standard_shift_hours ??
              DEFAULT_PAY_PROFILE.standard_shift_hours,
            half_day_threshold_hours:
              profileRow.half_day_threshold_hours ??
              DEFAULT_PAY_PROFILE.half_day_threshold_hours,
          }
        : DEFAULT_PAY_PROFILE;

    const hasCommissionTypesConfig =
      profileRow?.commission_types !== undefined &&
      profileRow?.commission_types !== null;
    const rawCommissionTypes = hasCommissionTypesConfig
      ? parseJsonArray(profileRow.commission_types)
      : null;
    const activeCommissionTypes =
      rawCommissionTypes && rawCommissionTypes.length > 0
        ? rawCommissionTypes
        : null;
    const workerCommissionRates = parseJsonArray(
      profileRow?.worker_commission_rates
    );
    const itemCommissionMap = new Map();
    for (const ic of parseJsonArray(profileRow?.item_commissions)) {
      const amt = Number(ic?.commission_amount);
      if (ic?.item_name && Number.isFinite(amt) && amt > 0) {
        itemCommissionMap.set(String(ic.item_name), amt);
      }
    }

    // Fetch all active shop logs in [periodStart, periodEnd] so shop-wide
    // on_duty_count per day is exact even for multi-worker days.
    const allShopLogRows = await sql`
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
        COALESCE(
          (
            SELECT json_agg(ct.code)
            FROM worker_commission_rates wcr
            JOIN commission_types ct
              ON ct.id = wcr.commission_type_id AND ct.deleted_at IS NULL
            WHERE wcr.shop_id = a.shop_id
              AND wcr.user_id = a.user_id
              AND wcr.is_enabled = FALSE
          ),
          '[]'::json
        ) AS disabled_commission_codes,
        a.source,
        a.notes,
        a.edited_by,
        a.created_at,
        a.updated_at
      FROM attendance_logs a
      WHERE a.shop_id = ${shopId}
        AND a.work_date >= ${periodStart}::date
        AND a.work_date <= ${periodEnd}::date
        AND a.deleted_at IS NULL
      ORDER BY a.work_date ASC, a.id ASC
    `;

    const {
      onDutyCountByKey: onDutyCountByDate,
      overriddenFoldsByKey: overriddenFoldsByDate,
      nonOverriddenFoldsOnDutyByKey: nonOverriddenFoldsOnDutyByDate,
      eligibleOnDutyByKeyCode: eligibleOnDutyByDateByCode,
      eligibleFractionByKeyCode: eligibleDayFractionByDateByCode,
      overriddenUnitsByKeyCode: overriddenUnitsByDateByCode,
      nonOverriddenOnDutyByKeyCode: nonOverriddenOnDutyByDateByCode,
      nonOverriddenFractionByKeyCode: nonOverriddenDayFractionByDateByCode,
    } = buildDailyCommissionPools(allShopLogRows, activeCommissionTypes ?? [], {
      getGroupKey: (row) => formatDateOnly(row.work_date),
      getDisabledCodes: (row) =>
        parseJsonArray(row.disabled_commission_codes).map(String),
    });

    const workerLogs = [];
    for (const row of allShopLogRows) {
      if (Number(row.user_id) === Number(userId)) {
        workerLogs.push(row);
      }
    }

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
      WHERE s.shop_id = ${shopId}
        AND s.deleted_at IS NULL
    `;

    const serviceFoldMap = new Map();
    const serviceCommissionMap = new Map();
    let hasFoldServices = false;
    let hasCommissionServices = false;
    for (const svc of serviceRows) {
      const count = Number(svc.fold_count) || 0;
      if (count > 0) hasFoldServices = true;
      serviceFoldMap.set(svc.service_name, count);

      const commList = parseJsonArray(svc.commissions);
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
          serviceCommissionMap.set(svc.service_name, cMap);
        }
      }
    }

    const openSaleRows = await sql`
      SELECT
        TO_CHAR((created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date, 'YYYY-MM-DD') AS work_date,
        items
      FROM open_sales
      WHERE shop_id = ${shopId}
        AND deleted_at IS NULL
        AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date >= ${periodStart}::date
        AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date <= ${periodEnd}::date
    `;

    const closedSaleRows = await sql`
      SELECT
        TO_CHAR((created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date, 'YYYY-MM-DD') AS work_date,
        items
      FROM closed_sales
      WHERE shop_id = ${shopId}
        AND deleted_at IS NULL
        AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date >= ${periodStart}::date
        AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE ${shopTimezone})::date <= ${periodEnd}::date
    `;

    const allSalesRows = [...openSaleRows, ...closedSaleRows];
    const shopDailyFolds = computeSaleFolds(allSalesRows, serviceFoldMap);
    const hasItemCommissions = itemCommissionMap.size > 0;
    const shopDailyCommissions = activeCommissionTypes
      ? computeSaleCommissions(
          allSalesRows,
          serviceCommissionMap,
          activeCommissionTypes,
          itemCommissionMap
        )
      : null;

    const overlapRows = await sql`
      SELECT
        id,
        TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start,
        TO_CHAR(period_end, 'YYYY-MM-DD') AS period_end,
        status,
        net_pay
      FROM payslips
      WHERE shop_id = ${shopId}
        AND user_id = ${userId}
        AND deleted_at IS NULL
        AND status IN ('finalized', 'paid')
        AND period_start <= ${periodEnd}::date
        AND period_end >= ${periodStart}::date
      ORDER BY period_end DESC, id DESC
    `;

    const overlap_warnings = overlapRows.map((row) => ({
      id: Number(row.id),
      period_start: formatDateOnly(row.period_start),
      period_end: formatDateOnly(row.period_end),
      status: row.status,
      net_pay: round2(Number(row.net_pay ?? 0)),
    }));

    return {
      profile,
      workerLogs,
      shopDailyFolds,
      onDutyCountByDate,
      overriddenFoldsByDate,
      nonOverriddenFoldsOnDutyByDate,
      commissionTypes: activeCommissionTypes,
      workerCommissionRates,
      shopDailyCommissions,
      eligibleOnDutyByDateByCode,
      eligibleDayFractionByDateByCode,
      overriddenUnitsByDateByCode,
      nonOverriddenOnDutyByDateByCode,
      nonOverriddenDayFractionByDateByCode,
      has_fold_services: hasFoldServices,
      has_commission_services:
        hasCommissionServices || hasFoldServices || hasItemCommissions,
      overlap_warnings,
    };
  };

  /**
   * GET /api/payroll/adjustments?user_id=&settled=all|unsettled|settled&from=&to=
   */
  const listAdjustments = async (req, res) => {
    try {
      let userId = null;
      if (req.query?.user_id !== undefined && req.query.user_id !== "") {
        userId = parsePositiveIntId(req.query.user_id);
        if (!userId) {
          return res
            .status(400)
            .json({ message: "user_id must be a valid positive integer" });
        }
      }

      const settled =
        req.query?.settled !== undefined && req.query.settled !== ""
          ? String(req.query.settled)
          : "all";
      if (!VALID_SETTLED_FILTERS.has(settled)) {
        return res
          .status(400)
          .json({ message: "settled must be one of: all, unsettled, settled" });
      }

      const from =
        req.query?.from !== undefined && req.query.from !== ""
          ? String(req.query.from)
          : null;
      if (from !== null && !isValidIsoDate(from)) {
        return res
          .status(400)
          .json({ message: "from must be a valid YYYY-MM-DD date" });
      }

      const to =
        req.query?.to !== undefined && req.query.to !== ""
          ? String(req.query.to)
          : null;
      if (to !== null && !isValidIsoDate(to)) {
        return res
          .status(400)
          .json({ message: "to must be a valid YYYY-MM-DD date" });
      }

      if (from && to && from > to) {
        return res
          .status(400)
          .json({ message: "from date must be on or before to date" });
      }

      const managerScopeId =
        req.user?.role === "manager" ? Number(req.user.id) : null;

      const rows = await sql`
        SELECT
          pa.id,
          pa.shop_id,
          pa.user_id,
          u.username,
          u.full_name,
          TO_CHAR(pa.adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
          pa.type,
          pa.amount,
          pa.notes,
          pa.payslip_id,
          p.status AS payslip_status,
          pa.linked_expense_id,
          pa.created_by,
          pa.created_at
        FROM payroll_adjustments pa
        JOIN users u
          ON u.id = pa.user_id
        LEFT JOIN payslips p
          ON p.id = pa.payslip_id AND p.deleted_at IS NULL
        WHERE pa.shop_id = ${req.shopId}
          AND pa.deleted_at IS NULL
          AND (${managerScopeId}::int IS NULL OR u.manager_id IS NULL OR u.manager_id = ${managerScopeId})
          AND (${userId}::int IS NULL OR pa.user_id = ${userId})
          AND (
            ${settled} = 'all'
            OR (${settled} = 'unsettled' AND pa.payslip_id IS NULL)
            OR (${settled} = 'settled' AND pa.payslip_id IS NOT NULL)
          )
          AND (${from}::date IS NULL OR pa.adjustment_date >= ${from}::date)
          AND (${to}::date IS NULL OR pa.adjustment_date <= ${to}::date)
        ORDER BY pa.adjustment_date DESC, pa.id DESC
      `;

      res.status(200).json({
        adjustments: rows.map(formatAdjustmentRow),
      });
    } catch (error) {
      console.error("Error listing payroll adjustments", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * POST /api/payroll/adjustments
   */
  const createAdjustment = async (req, res) => {
    try {
      const parsed = validateAdjustmentCreate(req.body);
      const target = await fetchTargetWorkerForWrite(parsed.user_id);
      if (
        !assertCanManageTargetForWrite(req, res, target, "Payroll adjustments")
      ) {
        return;
      }

      const adjAlloc = await sql`
        SELECT nextval(pg_get_serial_sequence('payroll_adjustments', 'id'))::int AS id
      `;
      const adjustmentId = Number(adjAlloc[0]?.id);
      if (!Number.isSafeInteger(adjustmentId) || adjustmentId <= 0) {
        throw new Error("Failed to allocate payroll adjustment id");
      }

      const workerDisplayName = target.full_name || target.username;

      if (parsed.post_to_expenses) {
        const salaryCat = await resolveOrCreateSalaryCategory(sql, req.shopId);
        const expAlloc = await sql`
          SELECT nextval(pg_get_serial_sequence('expenses', 'id'))::int AS id
        `;
        const expenseId = Number(expAlloc[0]?.id);
        if (!Number.isSafeInteger(expenseId) || expenseId <= 0) {
          throw new Error("Failed to allocate expense id");
        }

        const expenseNotes = `Cash Advance ${workerDisplayName} ${parsed.adjustment_date}`;
        const expenseInsertStmt = sql`
          INSERT INTO expenses (
            id, shop_id, expense_date, category_id, category_name,
            amount, notes, is_adjustment, source, created_by
          )
          VALUES (
            ${expenseId},
            ${req.shopId},
            ${parsed.adjustment_date}::date,
            ${salaryCat.id},
            ${salaryCat.name},
            ${parsed.amount},
            ${expenseNotes},
            FALSE,
            'payroll',
            ${req.user?.id ?? null}
          )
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
            created_by,
            created_at
        `;

        const adjInsertStmt = sql`
          INSERT INTO payroll_adjustments (
            id, shop_id, user_id, adjustment_date, type,
            amount, notes, linked_expense_id, created_by
          )
          VALUES (
            ${adjustmentId},
            ${req.shopId},
            ${parsed.user_id},
            ${parsed.adjustment_date}::date,
            ${parsed.type},
            ${parsed.amount},
            ${parsed.notes},
            ${expenseId},
            ${req.user?.id ?? null}
          )
          RETURNING
            id,
            shop_id,
            user_id,
            TO_CHAR(adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
            type,
            amount,
            notes,
            payslip_id,
            linked_expense_id,
            created_by,
            created_at
        `;

        const adjAuditStmt = auditQuery(req, {
          action: ACTIONS.payroll.adjustmentCreated,
          shop_id: req.shopId,
          entity_type: "payroll_adjustment",
          entity_id: adjustmentId,
          entity_label: `${workerDisplayName}:${parsed.type}:${parsed.adjustment_date}`,
          changes: {
            user_id: parsed.user_id,
            adjustment_date: parsed.adjustment_date,
            type: parsed.type,
            amount: parsed.amount,
            linked_expense_id: expenseId,
          },
        });

        const expAuditStmt = auditQuery(req, {
          action: ACTIONS.expense.create,
          shop_id: req.shopId,
          entity_type: "expense",
          entity_id: expenseId,
          entity_label: `${salaryCat.name} (₱${parsed.amount.toFixed(2)})`,
          changes: {
            expense_date: parsed.adjustment_date,
            category_id: salaryCat.id,
            category_name: salaryCat.name,
            amount: parsed.amount,
            notes: expenseNotes,
            source: "payroll",
          },
        });

        const txQueries = [
          ...(salaryCat.insertQuery ? [salaryCat.insertQuery] : []),
          expenseInsertStmt,
          adjInsertStmt,
          adjAuditStmt,
          expAuditStmt,
        ];

        const txResults = await sql.transaction(txQueries);
        const offset = salaryCat.insertQuery ? 1 : 0;
        const createdExpense = txResults[offset]?.[0] ?? null;
        const createdAdj = txResults[offset + 1]?.[0];

        return res.status(201).json({
          adjustment: formatAdjustmentRow({
            ...createdAdj,
            username: target.username,
            full_name: target.full_name,
            payslip_status: null,
          }),
          linked_expense: createdExpense,
        });
      }

      const adjInsertStmt = sql`
        INSERT INTO payroll_adjustments (
          id, shop_id, user_id, adjustment_date, type,
          amount, notes, linked_expense_id, created_by
        )
        VALUES (
          ${adjustmentId},
          ${req.shopId},
          ${parsed.user_id},
          ${parsed.adjustment_date}::date,
          ${parsed.type},
          ${parsed.amount},
          ${parsed.notes},
          NULL,
          ${req.user?.id ?? null}
        )
        RETURNING
          id,
          shop_id,
          user_id,
          TO_CHAR(adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
          type,
          amount,
          notes,
          payslip_id,
          linked_expense_id,
          created_by,
          created_at
      `;

      const adjAuditStmt = auditQuery(req, {
        action: ACTIONS.payroll.adjustmentCreated,
        shop_id: req.shopId,
        entity_type: "payroll_adjustment",
        entity_id: adjustmentId,
        entity_label: `${workerDisplayName}:${parsed.type}:${parsed.adjustment_date}`,
        changes: {
          user_id: parsed.user_id,
          adjustment_date: parsed.adjustment_date,
          type: parsed.type,
          amount: parsed.amount,
          linked_expense_id: null,
        },
      });

      const [insertedRows] = await sql.transaction([adjInsertStmt, adjAuditStmt]);
      const createdAdj = insertedRows?.[0];

      return res.status(201).json({
        adjustment: formatAdjustmentRow({
          ...createdAdj,
          username: target.username,
          full_name: target.full_name,
          payslip_status: null,
        }),
        linked_expense: null,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error creating payroll adjustment", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * DELETE /api/payroll/adjustments/:id
   */
  const deleteAdjustment = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid adjustment id" });
      }

      const deleteReason = normalizeDeleteReason(req.body);

      const existingRows = await sql`
        SELECT
          pa.id,
          pa.shop_id,
          pa.user_id,
          TO_CHAR(pa.adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
          pa.type,
          pa.amount,
          pa.notes,
          pa.payslip_id,
          pa.linked_expense_id,
          pa.created_by,
          pa.created_at,
          u.username,
          u.full_name,
          u.role,
          u.manager_id
        FROM payroll_adjustments pa
        JOIN users u
          ON u.id = pa.user_id
        WHERE pa.id = ${id}
          AND pa.shop_id = ${req.shopId}
          AND pa.deleted_at IS NULL
        LIMIT 1
      `;

      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ message: "Payroll adjustment not found" });
      }
      if (!canActorManageWorker(req.user, existing)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }
      if (existing.payslip_id !== null && existing.payslip_id !== undefined) {
        return res.status(409).json({
          message:
            "Cannot delete an adjustment that is already attached to a payslip",
        });
      }

      const deleteStmt = sql`
        UPDATE payroll_adjustments
        SET
          deleted_at = NOW(),
          deleted_by = ${req.user?.id ?? null},
          delete_reason = ${deleteReason}
        WHERE id = ${id}
          AND shop_id = ${req.shopId}
          AND payslip_id IS NULL
          AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          user_id,
          TO_CHAR(adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
          type,
          amount,
          notes,
          payslip_id,
          linked_expense_id,
          created_by,
          created_at
      `;

      const adjDate = formatDateOnly(existing.adjustment_date);
      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.adjustmentDeleted,
        shop_id: req.shopId,
        entity_type: "payroll_adjustment",
        entity_id: id,
        entity_label: `${existing.full_name || existing.username}:${existing.type}:${adjDate}`,
        changes: {
          user_id: Number(existing.user_id),
          adjustment_date: adjDate,
          type: existing.type,
          amount: round2(Number(existing.amount)),
          delete_reason: deleteReason,
        },
      });

      const [deletedRows] = await sql.transaction([deleteStmt, auditStmt]);
      const deletedRow = deletedRows?.[0];
      if (!deletedRow) {
        return res.status(409).json({
          message:
            "Adjustment could not be deleted (already settled or deleted)",
        });
      }

      res.status(200).json({
        deleted: true,
        id,
        adjustment: formatAdjustmentRow({
          ...deletedRow,
          username: existing.username,
          full_name: existing.full_name,
          payslip_status: null,
        }),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error deleting payroll adjustment", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * POST /api/payroll/payslips/preview
   */
  const previewPayslip = async (req, res) => {
    try {
      const parsed = validatePayslipPeriodPayload(req.body);
      const target = await fetchTargetWorkerForWrite(parsed.user_id);
      if (!assertCanManageTargetForWrite(req, res, target, "Payslips")) {
        return;
      }

      const context = await loadPeriodComputationContext({
        shopId: req.shopId,
        userId: parsed.user_id,
        periodStart: parsed.period_start,
        periodEnd: parsed.period_end,
      });

      const unsettledRows = await sql`
        SELECT
          id,
          shop_id,
          user_id,
          TO_CHAR(adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
          type,
          amount,
          notes,
          payslip_id,
          linked_expense_id,
          created_by,
          created_at
        FROM payroll_adjustments
        WHERE shop_id = ${req.shopId}
          AND user_id = ${parsed.user_id}
          AND payslip_id IS NULL
          AND deleted_at IS NULL
        ORDER BY adjustment_date ASC, id ASC
      `;

      const availableAdjustments = unsettledRows.map((row) =>
        formatAdjustmentRow({
          ...row,
          username: target.username,
          full_name: target.full_name,
          payslip_status: null,
        })
      );

      let selectedAdjustments = availableAdjustments;
      if (parsed.has_adjustment_ids) {
        const availableById = new Map(
          availableAdjustments.map((adj) => [adj.id, adj])
        );
        selectedAdjustments = [];
        for (const adjId of parsed.adjustment_ids) {
          const found = availableById.get(adjId);
          if (!found) {
            return res.status(400).json({
              message:
                "One or more selected adjustments are unavailable or already settled",
            });
          }
          selectedAdjustments.push(found);
        }
      }

      const computed = computePayslipPreview({
        profile: context.profile,
        attendanceLogs: context.workerLogs,
        shopDailyFolds: context.shopDailyFolds,
        onDutyCountByDate: context.onDutyCountByDate,
        overriddenFoldsByDate: context.overriddenFoldsByDate,
        nonOverriddenFoldsOnDutyByDate: context.nonOverriddenFoldsOnDutyByDate,
        adjustments: selectedAdjustments,
        ...(context.commissionTypes
          ? {
              commissionTypes: context.commissionTypes,
              workerCommissionRates: context.workerCommissionRates,
              shopDailyCommissions: context.shopDailyCommissions,
              eligibleOnDutyByDateByCode: context.eligibleOnDutyByDateByCode,
              eligibleDayFractionByDateByCode:
                context.eligibleDayFractionByDateByCode,
              overriddenUnitsByDateByCode: context.overriddenUnitsByDateByCode,
              nonOverriddenOnDutyByDateByCode:
                context.nonOverriddenOnDutyByDateByCode,
              nonOverriddenDayFractionByDateByCode:
                context.nonOverriddenDayFractionByDateByCode,
            }
          : {}),
      });

      res.status(200).json({
        worker: formatWorkerSummary(target),
        period_start: parsed.period_start,
        period_end: parsed.period_end,
        ...computed,
        has_fold_services: context.has_fold_services,
        has_commission_services: context.has_commission_services,
        available_adjustments: availableAdjustments,
        selected_adjustment_ids: selectedAdjustments.map((adj) => adj.id),
        overlap_warnings: context.overlap_warnings,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error previewing payslip", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * GET /api/payroll/payslips?user_id=&status=&from=&to=
   */
  const listPayslips = async (req, res) => {
    try {
      let userId = null;
      if (req.query?.user_id !== undefined && req.query.user_id !== "") {
        userId = parsePositiveIntId(req.query.user_id);
        if (!userId) {
          return res
            .status(400)
            .json({ message: "user_id must be a valid positive integer" });
        }
      }

      const status =
        req.query?.status !== undefined && req.query.status !== ""
          ? String(req.query.status)
          : null;
      if (status !== null && !VALID_STATUS_FILTERS.has(status)) {
        return res
          .status(400)
          .json({ message: "status must be one of: draft, finalized, paid" });
      }

      const from =
        req.query?.from !== undefined && req.query.from !== ""
          ? String(req.query.from)
          : null;
      if (from !== null && !isValidIsoDate(from)) {
        return res
          .status(400)
          .json({ message: "from must be a valid YYYY-MM-DD date" });
      }

      const to =
        req.query?.to !== undefined && req.query.to !== ""
          ? String(req.query.to)
          : null;
      if (to !== null && !isValidIsoDate(to)) {
        return res
          .status(400)
          .json({ message: "to must be a valid YYYY-MM-DD date" });
      }

      if (from && to && from > to) {
        return res
          .status(400)
          .json({ message: "from date must be on or before to date" });
      }

      const managerScopeId =
        req.user?.role === "manager" ? Number(req.user.id) : null;

      const rows = await sql`
        SELECT
          p.id,
          p.shop_id,
          s.name AS shop_name,
          p.user_id,
          u.username,
          u.full_name,
          TO_CHAR(p.period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(p.period_end, 'YYYY-MM-DD') AS period_end,
          p.status,
          p.daily_rate_snapshot,
          p.ot_hourly_rate_snapshot,
          p.fold_rate_snapshot,
          p.commission_rates_snapshot,
          p.commission_summary,
          p.total_days,
          p.basic_pay,
          p.total_ot_hours,
          p.ot_pay,
          p.total_folds,
          p.fold_commission,
          p.total_commission,
          p.gross_pay,
          p.total_additions,
          p.total_deductions,
          p.net_pay,
          p.daily_breakdown,
          p.linked_expense_id,
          p.paid_at,
          p.notes,
          p.created_by,
          p.created_at,
          p.updated_at
        FROM payslips p
        JOIN users u
          ON u.id = p.user_id
        LEFT JOIN shops s
          ON s.id = p.shop_id
        WHERE p.shop_id = ${req.shopId}
          AND p.deleted_at IS NULL
          AND (${managerScopeId}::int IS NULL OR u.manager_id IS NULL OR u.manager_id = ${managerScopeId})
          AND (${userId}::int IS NULL OR p.user_id = ${userId})
          AND (${status}::text IS NULL OR p.status = ${status})
          AND (${from}::date IS NULL OR p.period_end >= ${from}::date)
          AND (${to}::date IS NULL OR p.period_start <= ${to}::date)
        ORDER BY p.period_end DESC, p.id DESC
      `;

      res.status(200).json({
        payslips: rows.map(formatPayslipRow),
      });
    } catch (error) {
      console.error("Error listing payslips", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * GET /api/payroll/payslips/:id
   */
  const getPayslipById = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid payslip id" });
      }

      const rows = await sql`
        SELECT
          p.id,
          p.shop_id,
          s.name AS shop_name,
          p.user_id,
          u.username,
          u.full_name,
          u.role,
          u.manager_id,
          TO_CHAR(p.period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(p.period_end, 'YYYY-MM-DD') AS period_end,
          p.status,
          p.daily_rate_snapshot,
          p.ot_hourly_rate_snapshot,
          p.fold_rate_snapshot,
          p.commission_rates_snapshot,
          p.commission_summary,
          p.total_days,
          p.basic_pay,
          p.total_ot_hours,
          p.ot_pay,
          p.total_folds,
          p.fold_commission,
          p.total_commission,
          p.gross_pay,
          p.total_additions,
          p.total_deductions,
          p.net_pay,
          p.daily_breakdown,
          p.linked_expense_id,
          p.paid_at,
          p.notes,
          p.created_by,
          p.created_at,
          p.updated_at
        FROM payslips p
        JOIN users u
          ON u.id = p.user_id
        LEFT JOIN shops s
          ON s.id = p.shop_id
        WHERE p.id = ${id}
          AND p.shop_id = ${req.shopId}
          AND p.deleted_at IS NULL
        LIMIT 1
      `;

      const payslip = rows[0];
      if (!payslip) {
        return res.status(404).json({ message: "Payslip not found" });
      }
      if (!canActorManageWorker(req.user, payslip)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }

      const adjRows = await sql`
        SELECT
          pa.id,
          pa.shop_id,
          pa.user_id,
          TO_CHAR(pa.adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
          pa.type,
          pa.amount,
          pa.notes,
          pa.payslip_id,
          pa.linked_expense_id,
          pa.created_by,
          pa.created_at
        FROM payroll_adjustments pa
        WHERE pa.shop_id = ${req.shopId}
          AND pa.payslip_id = ${id}
          AND pa.deleted_at IS NULL
        ORDER BY pa.adjustment_date ASC, pa.id ASC
      `;

      res.status(200).json({
        payslip: formatPayslipRow(payslip),
        adjustments: adjRows.map((adj) =>
          formatAdjustmentRow({
            ...adj,
            username: payslip.username,
            full_name: payslip.full_name,
            payslip_status: payslip.status,
          })
        ),
      });
    } catch (error) {
      console.error("Error fetching payslip", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * POST /api/payroll/payslips
   */
  const createPayslip = async (req, res) => {
    try {
      const parsed = validatePayslipPeriodPayload(req.body);
      const target = await fetchTargetWorkerForWrite(parsed.user_id);
      if (!assertCanManageTargetForWrite(req, res, target, "Payslips")) {
        return;
      }

      let selectedAdjustments = [];
      if (parsed.adjustment_ids.length > 0) {
        const adjRows = await sql`
          SELECT
            id,
            shop_id,
            user_id,
            TO_CHAR(adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
            type,
            amount,
            notes,
            payslip_id,
            linked_expense_id,
            created_by,
            created_at,
            deleted_at
          FROM payroll_adjustments
          WHERE id = ANY(${parsed.adjustment_ids})
        `;

        const byId = new Map(adjRows.map((row) => [Number(row.id), row]));
        for (const adjId of parsed.adjustment_ids) {
          const row = byId.get(adjId);
          if (
            !row ||
            (row.deleted_at !== null && row.deleted_at !== undefined) ||
            Number(row.shop_id) !== Number(req.shopId) ||
            Number(row.user_id) !== Number(parsed.user_id)
          ) {
            return res.status(400).json({
              message:
                "One or more selected adjustments are invalid for this worker and shop",
            });
          }
          if (row.payslip_id !== null && row.payslip_id !== undefined) {
            return res.status(409).json({
              message:
                "One or more selected adjustments are already settled on another payslip",
            });
          }
          selectedAdjustments.push(row);
        }
      }

      const context = await loadPeriodComputationContext({
        shopId: req.shopId,
        userId: parsed.user_id,
        periodStart: parsed.period_start,
        periodEnd: parsed.period_end,
      });

      if (context.overlap_warnings.length > 0 && !parsed.allow_overlap) {
        return res.status(409).json({
          message:
            "Payslip period overlaps with existing finalized or paid payslips",
          overlap_warnings: context.overlap_warnings,
        });
      }

      const computed = computePayslipPreview({
        profile: context.profile,
        attendanceLogs: context.workerLogs,
        shopDailyFolds: context.shopDailyFolds,
        onDutyCountByDate: context.onDutyCountByDate,
        overriddenFoldsByDate: context.overriddenFoldsByDate,
        nonOverriddenFoldsOnDutyByDate: context.nonOverriddenFoldsOnDutyByDate,
        adjustments: selectedAdjustments,
        ...(context.commissionTypes
          ? {
              commissionTypes: context.commissionTypes,
              workerCommissionRates: context.workerCommissionRates,
              shopDailyCommissions: context.shopDailyCommissions,
              eligibleOnDutyByDateByCode: context.eligibleOnDutyByDateByCode,
              eligibleDayFractionByDateByCode:
                context.eligibleDayFractionByDateByCode,
              overriddenUnitsByDateByCode: context.overriddenUnitsByDateByCode,
              nonOverriddenOnDutyByDateByCode:
                context.nonOverriddenOnDutyByDateByCode,
              nonOverriddenDayFractionByDateByCode:
                context.nonOverriddenDayFractionByDateByCode,
            }
          : {}),
      });

      const allocated = await sql`
        SELECT nextval(pg_get_serial_sequence('payslips', 'id'))::int AS id
      `;
      const payslipId = Number(allocated[0]?.id);
      if (!Number.isSafeInteger(payslipId) || payslipId <= 0) {
        throw new Error("Failed to allocate payslip id");
      }

      const insertStmt = sql`
        INSERT INTO payslips (
          id,
          shop_id,
          user_id,
          period_start,
          period_end,
          status,
          daily_rate_snapshot,
          ot_hourly_rate_snapshot,
          fold_rate_snapshot,
          commission_rates_snapshot,
          commission_summary,
          total_days,
          basic_pay,
          total_ot_hours,
          ot_pay,
          total_folds,
          fold_commission,
          total_commission,
          gross_pay,
          total_additions,
          total_deductions,
          net_pay,
          daily_breakdown,
          notes,
          created_by,
          updated_at
        )
        VALUES (
          ${payslipId},
          ${req.shopId},
          ${parsed.user_id},
          ${parsed.period_start}::date,
          ${parsed.period_end}::date,
          'draft',
          ${computed.daily_rate_snapshot},
          ${computed.ot_hourly_rate_snapshot},
          ${computed.fold_rate_snapshot},
          ${JSON.stringify(computed.commission_rates_snapshot ?? [])}::jsonb,
          ${JSON.stringify(computed.commission_summary ?? [])}::jsonb,
          ${computed.total_days},
          ${computed.basic_pay},
          ${computed.total_ot_hours},
          ${computed.ot_pay},
          ${computed.total_folds},
          ${computed.fold_commission},
          ${computed.total_commission},
          ${computed.gross_pay},
          ${computed.total_additions},
          ${computed.total_deductions},
          ${computed.net_pay},
          ${JSON.stringify(computed.daily_breakdown)}::jsonb,
          ${parsed.notes},
          ${req.user?.id ?? null},
          NOW()
        )
        RETURNING
          id,
          shop_id,
          user_id,
          TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(period_end, 'YYYY-MM-DD') AS period_end,
          status,
          daily_rate_snapshot,
          ot_hourly_rate_snapshot,
          fold_rate_snapshot,
          commission_rates_snapshot,
          commission_summary,
          total_days,
          basic_pay,
          total_ot_hours,
          ot_pay,
          total_folds,
          fold_commission,
          total_commission,
          gross_pay,
          total_additions,
          total_deductions,
          net_pay,
          daily_breakdown,
          linked_expense_id,
          paid_at,
          notes,
          created_by,
          created_at,
          updated_at
      `;

      const txQueries = [insertStmt];
      if (parsed.adjustment_ids.length > 0) {
        txQueries.push(sql`
          UPDATE payroll_adjustments
          SET payslip_id = ${payslipId}
          WHERE id = ANY(${parsed.adjustment_ids})
            AND shop_id = ${req.shopId}
            AND user_id = ${parsed.user_id}
            AND payslip_id IS NULL
            AND deleted_at IS NULL
          RETURNING id
        `);
      }

      const workerDisplayName = target.full_name || target.username;
      txQueries.push(
        auditQuery(req, {
          action: ACTIONS.payroll.payslipCreated,
          shop_id: req.shopId,
          entity_type: "payslip",
          entity_id: payslipId,
          entity_label: `${workerDisplayName}:${parsed.period_start}..${parsed.period_end}`,
          changes: {
            user_id: parsed.user_id,
            period_start: parsed.period_start,
            period_end: parsed.period_end,
            gross_pay: computed.gross_pay,
            total_additions: computed.total_additions,
            total_deductions: computed.total_deductions,
            net_pay: computed.net_pay,
            adjustment_ids: parsed.adjustment_ids,
            allow_overlap: parsed.allow_overlap,
          },
        })
      );

      const txResults = await sql.transaction(txQueries);
      const createdPayslip = txResults[0]?.[0];

      res.status(201).json({
        payslip: formatPayslipRow({
          ...createdPayslip,
          username: target.username,
          full_name: target.full_name,
        }),
        adjustments: selectedAdjustments.map((adj) =>
          formatAdjustmentRow({
            ...adj,
            username: target.username,
            full_name: target.full_name,
            payslip_id: payslipId,
            payslip_status: "draft",
          })
        ),
        overlap_warnings: context.overlap_warnings,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error creating payslip", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * PATCH /api/payroll/payslips/:id/status
   */
  const updatePayslipStatus = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid payslip id" });
      }

      const parsed = validatePayslipStatusUpdate(req.body);

      const existingRows = await sql`
        SELECT
          p.id,
          p.shop_id,
          p.user_id,
          TO_CHAR(p.period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(p.period_end, 'YYYY-MM-DD') AS period_end,
          p.status,
          p.daily_rate_snapshot,
          p.ot_hourly_rate_snapshot,
          p.fold_rate_snapshot,
          p.commission_rates_snapshot,
          p.commission_summary,
          p.total_days,
          p.basic_pay,
          p.total_ot_hours,
          p.ot_pay,
          p.total_folds,
          p.fold_commission,
          p.total_commission,
          p.gross_pay,
          p.total_additions,
          p.total_deductions,
          p.net_pay,
          p.daily_breakdown,
          p.linked_expense_id,
          p.paid_at,
          p.notes,
          p.created_by,
          p.created_at,
          p.updated_at,
          u.username,
          u.full_name,
          u.role,
          u.manager_id
        FROM payslips p
        JOIN users u
          ON u.id = p.user_id
        WHERE p.id = ${id}
          AND p.shop_id = ${req.shopId}
          AND p.deleted_at IS NULL
        LIMIT 1
      `;

      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ message: "Payslip not found" });
      }
      if (!canActorManageWorker(req.user, existing)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }
      if (!canTransitionPayslipStatus(existing.status, parsed.status)) {
        return res.status(409).json({
          message: `Cannot transition payslip from '${existing.status}' to '${parsed.status}'`,
        });
      }

      const nextPaidAt =
        parsed.status === "paid"
          ? parsed.paid_date
            ? `${parsed.paid_date}T00:00:00.000Z`
            : (toUtcDate(now()) ?? new Date()).toISOString()
          : null;

      const auditAction =
        parsed.status === "paid"
          ? ACTIONS.payroll.payslipPaid
          : ACTIONS.payroll.payslipFinalized;

      const periodStart = formatDateOnly(existing.period_start);
      const periodEnd = formatDateOnly(existing.period_end);
      const workerDisplayName = existing.full_name || existing.username;

      const shouldPostToExpenses =
        parsed.post_to_expenses === true &&
        (existing.linked_expense_id === null ||
          existing.linked_expense_id === undefined);

      if (shouldPostToExpenses) {
        const netPayAmount = round2(Number(existing.net_pay ?? 0));
        if (netPayAmount <= 0) {
          return res.status(400).json({
            message: "Cannot post a payslip with net pay <= 0 to expenses",
          });
        }

        const salaryCat = await resolveOrCreateSalaryCategory(sql, req.shopId);
        const expAlloc = await sql`
          SELECT nextval(pg_get_serial_sequence('expenses', 'id'))::int AS id
        `;
        const expenseId = Number(expAlloc[0]?.id);
        if (!Number.isSafeInteger(expenseId) || expenseId <= 0) {
          throw new Error("Failed to allocate expense id");
        }

        const expenseDate = parsed.paid_date || periodEnd;
        const expenseNotes = `Salary ${workerDisplayName} ${periodStart} to ${periodEnd}`;

        const expenseInsertStmt = sql`
          INSERT INTO expenses (
            id, shop_id, expense_date, category_id, category_name,
            amount, notes, is_adjustment, source, created_by
          )
          VALUES (
            ${expenseId},
            ${req.shopId},
            ${expenseDate}::date,
            ${salaryCat.id},
            ${salaryCat.name},
            ${netPayAmount},
            ${expenseNotes},
            FALSE,
            'payroll',
            ${req.user?.id ?? null}
          )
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
            created_by,
            created_at
        `;

        const updatePayslipStmt = sql`
          UPDATE payslips
          SET
            status = ${parsed.status},
            paid_at = COALESCE(${nextPaidAt}::timestamp, paid_at),
            linked_expense_id = ${expenseId},
            updated_at = NOW()
          WHERE id = ${id}
            AND shop_id = ${req.shopId}
            AND deleted_at IS NULL
          RETURNING
            id,
            shop_id,
            user_id,
            TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start,
            TO_CHAR(period_end, 'YYYY-MM-DD') AS period_end,
            status,
            daily_rate_snapshot,
            ot_hourly_rate_snapshot,
            fold_rate_snapshot,
            total_days,
            basic_pay,
            total_ot_hours,
            ot_pay,
            total_folds,
            fold_commission,
            gross_pay,
            total_additions,
            total_deductions,
            net_pay,
            daily_breakdown,
            linked_expense_id,
            paid_at,
            notes,
            created_by,
            created_at,
            updated_at
        `;

        const payslipAuditStmt = auditQuery(req, {
          action: auditAction,
          shop_id: req.shopId,
          entity_type: "payslip",
          entity_id: id,
          entity_label: `${workerDisplayName}:${periodStart}..${periodEnd}`,
          changes: {
            before: {
              status: existing.status,
              linked_expense_id: existing.linked_expense_id ?? null,
            },
            after: {
              status: parsed.status,
              paid_at: nextPaidAt,
              linked_expense_id: expenseId,
            },
          },
        });

        const expAuditStmt = auditQuery(req, {
          action: ACTIONS.expense.create,
          shop_id: req.shopId,
          entity_type: "expense",
          entity_id: expenseId,
          entity_label: `${salaryCat.name} (₱${netPayAmount.toFixed(2)})`,
          changes: {
            expense_date: expenseDate,
            category_id: salaryCat.id,
            category_name: salaryCat.name,
            amount: netPayAmount,
            notes: expenseNotes,
            source: "payroll",
            payslip_id: id,
          },
        });

        const txQueries = [
          ...(salaryCat.insertQuery ? [salaryCat.insertQuery] : []),
          expenseInsertStmt,
          updatePayslipStmt,
          payslipAuditStmt,
          expAuditStmt,
        ];

        const txResults = await sql.transaction(txQueries);
        const offset = salaryCat.insertQuery ? 1 : 0;
        const createdExpense = txResults[offset]?.[0] ?? null;
        const updatedPayslip = txResults[offset + 1]?.[0];

        return res.status(200).json({
          payslip: formatPayslipRow({
            ...updatedPayslip,
            username: existing.username,
            full_name: existing.full_name,
          }),
          linked_expense: createdExpense,
        });
      }

      const updatePayslipStmt = sql`
        UPDATE payslips
        SET
          status = ${parsed.status},
          paid_at = COALESCE(${nextPaidAt}::timestamp, paid_at),
          updated_at = NOW()
        WHERE id = ${id}
          AND shop_id = ${req.shopId}
          AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          user_id,
          TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(period_end, 'YYYY-MM-DD') AS period_end,
          status,
          daily_rate_snapshot,
          ot_hourly_rate_snapshot,
          fold_rate_snapshot,
          total_days,
          basic_pay,
          total_ot_hours,
          ot_pay,
          total_folds,
          fold_commission,
          gross_pay,
          total_additions,
          total_deductions,
          net_pay,
          daily_breakdown,
          linked_expense_id,
          paid_at,
          notes,
          created_by,
          created_at,
          updated_at
      `;

      const payslipAuditStmt = auditQuery(req, {
        action: auditAction,
        shop_id: req.shopId,
        entity_type: "payslip",
        entity_id: id,
        entity_label: `${workerDisplayName}:${periodStart}..${periodEnd}`,
        changes: {
          before: { status: existing.status },
          after: { status: parsed.status, paid_at: nextPaidAt },
        },
      });

      const [updatedRows] = await sql.transaction([
        updatePayslipStmt,
        payslipAuditStmt,
      ]);
      const updatedPayslip = updatedRows?.[0];
      if (!updatedPayslip) {
        return res.status(404).json({ message: "Payslip not found" });
      }

      res.status(200).json({
        payslip: formatPayslipRow({
          ...updatedPayslip,
          username: existing.username,
          full_name: existing.full_name,
        }),
        linked_expense: null,
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error updating payslip status", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * DELETE /api/payroll/payslips/:id
   */
  const deletePayslip = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(400).json({ message: "Invalid payslip id" });
      }

      const deleteReason = normalizeDeleteReason(req.body);

      const existingRows = await sql`
        SELECT
          p.id,
          p.shop_id,
          p.user_id,
          TO_CHAR(p.period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(p.period_end, 'YYYY-MM-DD') AS period_end,
          p.status,
          p.net_pay,
          u.username,
          u.full_name,
          u.role,
          u.manager_id
        FROM payslips p
        JOIN users u
          ON u.id = p.user_id
        WHERE p.id = ${id}
          AND p.shop_id = ${req.shopId}
          AND p.deleted_at IS NULL
        LIMIT 1
      `;

      const existing = existingRows[0];
      if (!existing) {
        return res.status(404).json({ message: "Payslip not found" });
      }
      if (!canActorManageWorker(req.user, existing)) {
        return res.status(403).json({
          message: "You are not assigned to manage this worker",
        });
      }
      if (existing.status !== "draft") {
        return res.status(409).json({
          message: "Only draft payslips can be deleted",
        });
      }

      const deleteStmt = sql`
        UPDATE payslips
        SET
          deleted_at = NOW(),
          deleted_by = ${req.user?.id ?? null},
          delete_reason = ${deleteReason},
          updated_at = NOW()
        WHERE id = ${id}
          AND shop_id = ${req.shopId}
          AND status = 'draft'
          AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          user_id,
          TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(period_end, 'YYYY-MM-DD') AS period_end,
          status,
          daily_rate_snapshot,
          ot_hourly_rate_snapshot,
          fold_rate_snapshot,
          total_days,
          basic_pay,
          total_ot_hours,
          ot_pay,
          total_folds,
          fold_commission,
          gross_pay,
          total_additions,
          total_deductions,
          net_pay,
          daily_breakdown,
          linked_expense_id,
          paid_at,
          notes,
          created_by,
          created_at,
          updated_at
      `;

      const detachAdjStmt = sql`
        UPDATE payroll_adjustments
        SET payslip_id = NULL
        WHERE shop_id = ${req.shopId}
          AND payslip_id = ${id}
          AND deleted_at IS NULL
        RETURNING id
      `;

      const periodStart = formatDateOnly(existing.period_start);
      const periodEnd = formatDateOnly(existing.period_end);
      const auditStmt = auditQuery(req, {
        action: ACTIONS.payroll.payslipDeleted,
        shop_id: req.shopId,
        entity_type: "payslip",
        entity_id: id,
        entity_label: `${existing.full_name || existing.username}:${periodStart}..${periodEnd}`,
        changes: {
          user_id: Number(existing.user_id),
          period_start: periodStart,
          period_end: periodEnd,
          net_pay: round2(Number(existing.net_pay ?? 0)),
          delete_reason: deleteReason,
        },
      });

      const [deletedRows, detachedRows] = await sql.transaction([
        deleteStmt,
        detachAdjStmt,
        auditStmt,
      ]);

      const deletedRow = deletedRows?.[0];
      if (!deletedRow) {
        return res.status(409).json({
          message: "Payslip could not be deleted (must remain in draft status)",
        });
      }

      res.status(200).json({
        deleted: true,
        id,
        detached_adjustment_ids: (detachedRows ?? []).map((r) => Number(r.id)),
        payslip: formatPayslipRow({
          ...deletedRow,
          username: existing.username,
          full_name: existing.full_name,
        }),
      });
    } catch (error) {
      if (error?.status === 400) {
        return res.status(400).json({ message: error.message });
      }
      console.error("Error deleting payslip", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  /**
   * GET /api/payroll/payslips/mine
   * Worker self-service: returns non-deleted finalized/paid payslips across ALL shops.
   */
  const getMyPayslips = async (req, res) => {
    try {
      const payslipRows = await sql`
        SELECT
          p.id,
          p.shop_id,
          s.name AS shop_name,
          p.user_id,
          TO_CHAR(p.period_start, 'YYYY-MM-DD') AS period_start,
          TO_CHAR(p.period_end, 'YYYY-MM-DD') AS period_end,
          p.status,
          p.daily_rate_snapshot,
          p.ot_hourly_rate_snapshot,
          p.fold_rate_snapshot,
          p.commission_rates_snapshot,
          p.commission_summary,
          p.total_days,
          p.basic_pay,
          p.total_ot_hours,
          p.ot_pay,
          p.total_folds,
          p.fold_commission,
          p.total_commission,
          p.gross_pay,
          p.total_additions,
          p.total_deductions,
          p.net_pay,
          p.daily_breakdown,
          p.linked_expense_id,
          p.paid_at,
          p.notes,
          p.created_by,
          p.created_at,
          p.updated_at
        FROM payslips p
        LEFT JOIN shops s
          ON s.id = p.shop_id
        WHERE p.user_id = ${req.user.id}
          AND p.deleted_at IS NULL
          AND p.status IN ('finalized', 'paid')
        ORDER BY p.period_end DESC, p.id DESC
      `;

      const adjByPayslipId = new Map();
      if (payslipRows.length > 0) {
        const payslipIds = payslipRows.map((row) => Number(row.id));
        const adjRows = await sql`
          SELECT
            pa.id,
            pa.shop_id,
            pa.user_id,
            TO_CHAR(pa.adjustment_date, 'YYYY-MM-DD') AS adjustment_date,
            pa.type,
            pa.amount,
            pa.notes,
            pa.payslip_id,
            pa.linked_expense_id,
            pa.created_by,
            pa.created_at
          FROM payroll_adjustments pa
          WHERE pa.user_id = ${req.user.id}
            AND pa.payslip_id = ANY(${payslipIds})
            AND pa.deleted_at IS NULL
          ORDER BY pa.adjustment_date ASC, pa.id ASC
        `;

        for (const adj of adjRows) {
          const pid = Number(adj.payslip_id);
          if (!adjByPayslipId.has(pid)) adjByPayslipId.set(pid, []);
          adjByPayslipId.get(pid).push(adj);
        }
      }

      const payslips = payslipRows.map((row) =>
        formatPayslipRow({
          ...row,
          adjustments: adjByPayslipId.get(Number(row.id)) ?? [],
        })
      );

      res.status(200).json({ payslips });
    } catch (error) {
      console.error("Error fetching personal payslips", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  return {
    listAdjustments,
    createAdjustment,
    deleteAdjustment,
    previewPayslip,
    listPayslips,
    getPayslipById,
    createPayslip,
    updatePayslipStatus,
    deletePayslip,
    getMyPayslips,
  };
}

export const {
  listAdjustments,
  createAdjustment,
  deleteAdjustment,
  previewPayslip,
  listPayslips,
  getPayslipById,
  createPayslip,
  updatePayslipStatus,
  deletePayslip,
  getMyPayslips,
} = makePayrollHandlers();
