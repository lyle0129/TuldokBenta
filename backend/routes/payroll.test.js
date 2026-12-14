import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { app } = await import("../server.js");
const { requireAuth } = await import("../middleware/auth.js");
const { resolveShop } = await import("../middleware/shopScope.js");
const { default: payrollRouter } = await import("./payroll.js");
const { makePayrollHandlers } = await import(
  "../controllers/payrollController.js"
);
const { makeAuditQuery, ACTIONS } = await import("../utils/audit.js");

const routeLayerFor = (router, method, path) =>
  router.stack.find(
    (layer) => layer.route?.path === path && layer.route.methods?.[method]
  );

const invokeMiddleware = (fn, req) => {
  let statusCode = null;
  let body = null;
  let nextCalled = false;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };
  fn(req, res, () => {
    nextCalled = true;
  });
  return { statusCode, body, nextCalled };
};

const invokeHandler = async (handler, req) => {
  let statusCode = null;
  let body = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };
  await handler(req, res);
  return { statusCode, body };
};

const createMockSql = (scriptedResults = [], txError = null) => {
  const calls = [];
  let cursor = 0;

  const sql = (strings, ...values) => {
    const queryText = strings.join("?");
    calls.push({ queryText, values });
    const result = scriptedResults[cursor++];
    if (result instanceof Error) {
      return Promise.reject(result);
    }
    return Promise.resolve(result ?? []);
  };

  sql.transaction = async (queries) => {
    const resolved = await Promise.all(queries);
    if (txError instanceof Error) throw txError;
    return resolved;
  };

  sql.calls = calls;
  return sql;
};

describe("payroll router mounting, route ordering & role guards", () => {
  test("mounts /api/payroll in server.js behind requireAuth and resolveShop", () => {
    const layers = app._router.stack.filter((layer) =>
      layer.regexp?.test("/api/payroll/payslips")
    );
    const handles = layers.map((l) => l.handle);
    assert.ok(handles.includes(requireAuth));
    assert.ok(handles.includes(resolveShop));
    assert.ok(handles.includes(payrollRouter));
    const authIdx = handles.indexOf(requireAuth);
    const shopIdx = handles.indexOf(resolveShop);
    const routerIdx = handles.indexOf(payrollRouter);
    assert.ok(authIdx < shopIdx && shopIdx < routerIdx);
  });

  test("registers /payslips/mine and /payslips/preview before /payslips/:id", () => {
    const paths = payrollRouter.stack
      .filter((layer) => layer.route)
      .map((layer) => layer.route.path);

    const mineIdx = paths.indexOf("/payslips/mine");
    const previewIdx = paths.indexOf("/payslips/preview");
    const idIdx = paths.indexOf("/payslips/:id");

    assert.ok(mineIdx !== -1, "/payslips/mine must be registered");
    assert.ok(previewIdx !== -1, "/payslips/preview must be registered");
    assert.ok(idIdx !== -1, "/payslips/:id must be registered");
    assert.ok(mineIdx < idIdx, "/payslips/mine must precede /payslips/:id");
    assert.ok(previewIdx < idIdx, "/payslips/preview must precede /payslips/:id");
  });

  test("managerUp guards protect manager endpoints and deny worker", () => {
    for (const [method, path] of [
      ["get", "/profiles"],
      ["put", "/profiles/:userId"],
      ["get", "/adjustments"],
      ["post", "/adjustments"],
      ["delete", "/adjustments/:id"],
      ["post", "/payslips/preview"],
      ["get", "/payslips"],
      ["post", "/payslips"],
      ["get", "/payslips/:id"],
      ["patch", "/payslips/:id/status"],
      ["delete", "/payslips/:id"],
    ]) {
      const layer = routeLayerFor(payrollRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} missing`);
      const guard = layer.route.stack[0].handle;

      assert.equal(
        invokeMiddleware(guard, { user: { id: 1, role: "worker" } }).statusCode,
        403
      );
      assert.equal(invokeMiddleware(guard, {}).statusCode, 403);
      assert.equal(
        invokeMiddleware(guard, { user: { id: 2, role: "manager" } }).nextCalled,
        true
      );
      assert.equal(
        invokeMiddleware(guard, { user: { id: 3, role: "super_admin" } }).nextCalled,
        true
      );
    }
  });

  test("GET /payslips/mine allows worker, manager, and super_admin", () => {
    const layer = routeLayerFor(payrollRouter, "get", "/payslips/mine");
    assert.ok(layer, "GET /payslips/mine missing");
    const guard = layer.route.stack[0].handle;

    for (const role of ["worker", "manager", "super_admin"]) {
      assert.equal(
        invokeMiddleware(guard, { user: { id: 1, role } }).nextCalled,
        true
      );
    }
    assert.equal(
      invokeMiddleware(guard, { user: { id: 1, role: "guest" } }).statusCode,
      403
    );
    assert.equal(invokeMiddleware(guard, {}).statusCode, 403);
  });
});

describe("payrollController adjustments", () => {
  test("listAdjustments filters by settled/manager scope without user_shops join", async () => {
    const sql = createMockSql([
      [
        {
          id: 11,
          shop_id: 2,
          user_id: 7,
          username: "ana",
          full_name: "Ana Santos",
          adjustment_date: "2026-12-10",
          type: "cash_advance",
          amount: "1000.00",
          notes: "1st give",
          payslip_id: null,
          payslip_status: null,
          linked_expense_id: 50,
          created_by: 5,
          created_at: "2026-12-10 09:00:00",
        },
      ],
    ]);
    const { listAdjustments } = makePayrollHandlers({ sql });

    const res = await invokeHandler(listAdjustments, {
      shopId: 2,
      user: { id: 5, role: "manager" },
      query: { settled: "unsettled", user_id: "7", from: "2026-12-01", to: "2026-12-15" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.adjustments.length, 1);
    assert.equal(res.body.adjustments[0].amount, 1000);
    assert.equal(res.body.adjustments[0].linked_expense_id, 50);
    assert.equal(sql.calls[0].queryText.includes("user_shops"), false);
    assert.match(sql.calls[0].queryText, /u\.manager_id IS NULL OR u\.manager_id =/);
  });

  test("createAdjustment with post_to_expenses creates Salary category, expense, adjustment, and both audits atomically", async () => {
    const sql = createMockSql([
      // 1. Worker lookup
      [{ id: 7, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null }],
      // 2. Allocate adjustmentId
      [{ id: 31 }],
      // 3. resolveOrCreateSalaryCategory: SELECT existing -> none
      [],
      // 4. resolveOrCreateSalaryCategory: nextval expense_categories
      [{ id: 201 }],
      // 5. resolveOrCreateSalaryCategory: insertQuery (created before expAlloc)
      [{ id: 201, shop_id: 2, code: "salary", name: "Salary" }],
      // 6. Allocate expenseId
      [{ id: 901 }],
      // 7. Insert expense
      [
        {
          id: 901,
          shop_id: 2,
          expense_date: "2026-12-12",
          category_id: 201,
          category_name: "Salary",
          amount: "1500.00",
          notes: "Cash Advance Ana Santos 2026-12-12",
          is_adjustment: false,
          source: "payroll",
          created_by: 5,
        },
      ],
      // 8. Insert payroll_adjustment
      [
        {
          id: 31,
          shop_id: 2,
          user_id: 7,
          adjustment_date: "2026-12-12",
          type: "cash_advance",
          amount: "1500.00",
          notes: "Mid-period CA",
          payslip_id: null,
          linked_expense_id: 901,
          created_by: 5,
          created_at: "2026-12-12 08:00:00",
        },
      ],
      // 9. Audit adjustmentCreated
      [],
      // 10. Audit expense.create
      [],
    ]);
    const auditQuery = makeAuditQuery(sql);
    const { createAdjustment } = makePayrollHandlers({ sql, auditQuery });

    const res = await invokeHandler(createAdjustment, {
      shopId: 2,
      user: { id: 5, username: "maria", role: "manager" },
      ip: "127.0.0.1",
      body: {
        user_id: 7,
        adjustment_date: "2026-12-12",
        type: "cash_advance",
        amount: 1500,
        notes: "Mid-period CA",
        post_to_expenses: true,
      },
    });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.adjustment.id, 31);
    assert.equal(res.body.adjustment.linked_expense_id, 901);
    assert.equal(res.body.linked_expense.id, 901);
    assert.equal(
      res.body.linked_expense.notes,
      "Cash Advance Ana Santos 2026-12-12"
    );

    const auditCalls = sql.calls.filter((c) =>
      c.queryText.includes("INSERT INTO audit_log")
    );
    assert.equal(auditCalls.length, 2);
    assert.equal(auditCalls[0].values[4], ACTIONS.payroll.adjustmentCreated);
    assert.equal(auditCalls[1].values[4], ACTIONS.expense.create);
  });

  test("createAdjustment rejects post_to_expenses on non-cash_advance and enforces worker scope", async () => {
    const { createAdjustment } = makePayrollHandlers({ sql: createMockSql([]) });

    const badPost = await invokeHandler(createAdjustment, {
      shopId: 2,
      user: { id: 5, role: "manager" },
      body: {
        user_id: 7,
        adjustment_date: "2026-12-12",
        type: "shortage",
        amount: 200,
        post_to_expenses: true,
      },
    });
    assert.equal(badPost.statusCode, 400);

    const wrongMgr = await invokeHandler(
      makePayrollHandlers({
        sql: createMockSql([
          [{ id: 7, username: "ana", full_name: "Ana", role: "worker", is_active: true, manager_id: 99 }],
        ]),
      }).createAdjustment,
      {
        shopId: 2,
        user: { id: 5, role: "manager" },
        body: {
          user_id: 7,
          adjustment_date: "2026-12-12",
          type: "cash_advance",
          amount: 500,
        },
      }
    );
    assert.equal(wrongMgr.statusCode, 403);
  });

  test("deleteAdjustment returns 409 when settled and soft-deletes unsettled adjustment with audit", async () => {
    const settledSql = createMockSql([
      [
        {
          id: 31,
          shop_id: 2,
          user_id: 7,
          adjustment_date: "2026-12-12",
          type: "cash_advance",
          amount: "500.00",
          payslip_id: 88,
          username: "ana",
          full_name: "Ana",
          role: "worker",
          manager_id: null,
        },
      ],
    ]);
    const settledRes = await invokeHandler(
      makePayrollHandlers({ sql: settledSql }).deleteAdjustment,
      {
        shopId: 2,
        params: { id: "31" },
        user: { id: 5, role: "manager" },
        body: { reason: "Mistake" },
      }
    );
    assert.equal(settledRes.statusCode, 409);

    const unsettledSql = createMockSql([
      [
        {
          id: 32,
          shop_id: 2,
          user_id: 7,
          adjustment_date: "2026-12-12",
          type: "bonus",
          amount: "300.00",
          payslip_id: null,
          username: "ana",
          full_name: "Ana",
          role: "worker",
          manager_id: null,
        },
      ],
      [
        {
          id: 32,
          shop_id: 2,
          user_id: 7,
          adjustment_date: "2026-12-12",
          type: "bonus",
          amount: "300.00",
          notes: null,
          payslip_id: null,
          linked_expense_id: null,
          created_by: 5,
          created_at: "2026-12-12 08:00:00",
        },
      ],
      [],
    ]);
    const auditQuery = makeAuditQuery(unsettledSql);
    const okRes = await invokeHandler(
      makePayrollHandlers({ sql: unsettledSql, auditQuery }).deleteAdjustment,
      {
        shopId: 2,
        params: { id: "32" },
        user: { id: 5, username: "maria", role: "manager" },
        body: { reason: "Duplicate entry" },
      }
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.deleted, true);
    assert.match(unsettledSql.calls[1].queryText, /deleted_at = NOW\(\)/);
    assert.equal(
      unsettledSql.calls[2].values[4],
      ACTIONS.payroll.adjustmentDeleted
    );
  });
});

describe("payrollController payslips preview & create", () => {
  test("previewPayslip computes cross-shop worker preview with overlap_warnings and has_fold_services=false", async () => {
    const sql = createMockSql([
      // 1. Target worker (cross-shop: no user_shops check)
      [{ id: 7, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null }],
      // 2. Pay profile
      [{ daily_rate: "500.00", ot_hourly_rate: "75.00", fold_rate: "10.00" }],
      // 3. All shop attendance logs in period (2 workers on 2026-12-14)
      [
        { id: 1, shop_id: 2, user_id: 7, work_date: "2026-12-14", day_fraction: "1.00", ot_hours: "2.00", fold_share_override: null },
        { id: 2, shop_id: 2, user_id: 8, work_date: "2026-12-14", day_fraction: "1.00", ot_hours: "0.00", fold_share_override: null },
      ],
      // 4. Services (all fold_count = 0 -> has_fold_services = false)
      [{ service_name: "Wash", fold_count: 0 }],
      // 5. Open sales
      [],
      // 6. Closed sales
      [],
      // 7. Overlap warnings
      [{ id: 15, period_start: "2026-12-01", period_end: "2026-12-14", status: "finalized", net_pay: "2500.00" }],
      // 8. Unsettled adjustments
      [
        { id: 40, shop_id: 2, user_id: 7, adjustment_date: "2026-12-13", type: "cash_advance", amount: "200.00", notes: "CA", payslip_id: null, linked_expense_id: null },
      ],
    ]);

    const { previewPayslip } = makePayrollHandlers({ sql });
    const res = await invokeHandler(previewPayslip, {
      shopId: 2,
      user: { id: 5, role: "manager" },
      body: {
        user_id: 7,
        period_start: "2026-12-10",
        period_end: "2026-12-15",
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.has_fold_services, false);
    assert.equal(res.body.basic_pay, 500);
    assert.equal(res.body.ot_pay, 150);
    assert.equal(res.body.gross_pay, 650);
    assert.equal(res.body.total_deductions, 200);
    assert.equal(res.body.net_pay, 450);
    assert.equal(res.body.overlap_warnings.length, 1);
    assert.deepEqual(res.body.selected_adjustment_ids, [40]);

    for (const call of sql.calls) {
      assert.equal(call.queryText.includes("user_shops"), false);
      assert.equal(call.queryText.includes("timezone"), false);
    }
  });

  test("createPayslip returns 409 on overlap unless allow_overlap=true, and settles adjustments atomically", async () => {
    const overlapSql = createMockSql([
      [{ id: 7, username: "ana", full_name: "Ana", role: "worker", is_active: true, manager_id: null }],
      [{ daily_rate: "500.00", ot_hourly_rate: "75.00", fold_rate: "10.00" }],
      [{ id: 1, shop_id: 2, user_id: 7, work_date: "2026-12-14", day_fraction: "1.00", ot_hours: "0.00", fold_share_override: null }],
      [{ service_name: "Full Service", fold_count: 1 }],
      [],
      [],
      [{ id: 15, period_start: "2026-12-01", period_end: "2026-12-14", status: "paid", net_pay: "3000.00" }],
    ]);

    const conflictRes = await invokeHandler(
      makePayrollHandlers({ sql: overlapSql }).createPayslip,
      {
        shopId: 2,
        user: { id: 5, role: "manager" },
        body: {
          user_id: 7,
          period_start: "2026-12-10",
          period_end: "2026-12-15",
        },
      }
    );
    assert.equal(conflictRes.statusCode, 409);
    assert.equal(conflictRes.body.overlap_warnings.length, 1);

    const createSql = createMockSql([
      // 1. Worker lookup
      [{ id: 7, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null }],
      // 2. Selected adjustments validation
      [{ id: 40, shop_id: 2, user_id: 7, adjustment_date: "2026-12-13", type: "cash_advance", amount: "200.00", notes: "CA", payslip_id: null, linked_expense_id: null, deleted_at: null }],
      // 3. Pay profile
      [{ daily_rate: "500.00", ot_hourly_rate: "75.00", fold_rate: "10.00" }],
      // 4. Attendance logs
      [{ id: 1, shop_id: 2, user_id: 7, work_date: "2026-12-14", day_fraction: "1.00", ot_hours: "0.00", fold_share_override: null }],
      // 5. Services
      [{ service_name: "Full Service", fold_count: 1 }],
      // 6. Open sales
      [],
      // 7. Closed sales
      [{ work_date: "2026-12-14", items: [{ type: "service", service_name: "Full Service", qty: 10 }] }],
      // 8. Overlap warnings
      [{ id: 15, period_start: "2026-12-01", period_end: "2026-12-14", status: "paid", net_pay: "3000.00" }],
      // 9. nextval payslipId
      [{ id: 99 }],
      // 10. Insert payslip
      [
        {
          id: 99,
          shop_id: 2,
          user_id: 7,
          period_start: "2026-12-10",
          period_end: "2026-12-15",
          status: "draft",
          daily_rate_snapshot: "500.00",
          ot_hourly_rate_snapshot: "75.00",
          fold_rate_snapshot: "10.00",
          total_days: "1.00",
          basic_pay: "500.00",
          total_ot_hours: "0.00",
          ot_pay: "0.00",
          total_folds: "10.00",
          fold_commission: "100.00",
          gross_pay: "600.00",
          total_additions: "0.00",
          total_deductions: "200.00",
          net_pay: "400.00",
          daily_breakdown: [{ work_date: "2026-12-14", day_total: 600 }],
          linked_expense_id: null,
          paid_at: null,
          notes: null,
        },
      ],
      // 11. Update payroll_adjustments
      [{ id: 40 }],
      // 12. Audit payslipCreated
      [],
    ]);

    const auditQuery = makeAuditQuery(createSql);
    const okRes = await invokeHandler(
      makePayrollHandlers({ sql: createSql, auditQuery }).createPayslip,
      {
        shopId: 2,
        user: { id: 5, username: "maria", role: "manager" },
        body: {
          user_id: 7,
          period_start: "2026-12-10",
          period_end: "2026-12-15",
          adjustment_ids: [40],
          allow_overlap: true,
        },
      }
    );

    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.payslip.id, 99);
    assert.equal(okRes.body.payslip.status, "draft");
    assert.equal(okRes.body.payslip.net_pay, 400);
    assert.equal(okRes.body.adjustments[0].payslip_id, 99);
    assert.equal(createSql.calls[11].values[4], ACTIONS.payroll.payslipCreated);
  });
});

describe("payrollController status, Post to Expenses, delete & /mine", () => {
  test("updatePayslipStatus enforces transitions, rejects net_pay <= 0 on post_to_expenses, and posts expense atomically", async () => {
    // 1. Invalid backward transition paid -> finalized => 409
    const paidSlipSql = createMockSql([
      [{ id: 99, shop_id: 2, user_id: 7, period_start: "2026-12-01", period_end: "2026-12-15", status: "paid", net_pay: "1000.00", username: "ana", full_name: "Ana", role: "worker", manager_id: null }],
    ]);
    const backwardRes = await invokeHandler(
      makePayrollHandlers({ sql: paidSlipSql }).updatePayslipStatus,
      {
        shopId: 2,
        params: { id: "99" },
        user: { id: 5, role: "manager" },
        body: { status: "finalized" },
      }
    );
    assert.equal(backwardRes.statusCode, 409);

    // 2. net_pay <= 0 with post_to_expenses: true => 400
    const zeroNetSql = createMockSql([
      [{ id: 99, shop_id: 2, user_id: 7, period_start: "2026-12-01", period_end: "2026-12-15", status: "draft", net_pay: "0.00", linked_expense_id: null, username: "ana", full_name: "Ana", role: "worker", manager_id: null }],
    ]);
    const zeroNetRes = await invokeHandler(
      makePayrollHandlers({ sql: zeroNetSql }).updatePayslipStatus,
      {
        shopId: 2,
        params: { id: "99" },
        user: { id: 5, role: "manager" },
        body: { status: "paid", post_to_expenses: true },
      }
    );
    assert.equal(zeroNetRes.statusCode, 400);

    // 3. Valid transition finalized -> paid + post_to_expenses: true using existing Salary category
    const sql = createMockSql([
      // 1. Existing payslip
      [
        {
          id: 99,
          shop_id: 2,
          user_id: 7,
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          status: "finalized",
          net_pay: "4500.00",
          linked_expense_id: null,
          username: "ana",
          full_name: "Ana Santos",
          role: "worker",
          manager_id: null,
        },
      ],
      // 2. resolveOrCreateSalaryCategory: existing Salary category
      [{ id: 12, code: "salary", name: "Salary" }],
      // 3. nextval expenseId
      [{ id: 777 }],
      // 4. Insert expense
      [
        {
          id: 777,
          shop_id: 2,
          expense_date: "2026-12-16",
          category_id: 12,
          category_name: "Salary",
          amount: "4500.00",
          notes: "Salary Ana Santos 2026-12-01 to 2026-12-15",
          is_adjustment: false,
          source: "payroll",
        },
      ],
      // 5. Update payslip
      [
        {
          id: 99,
          shop_id: 2,
          user_id: 7,
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          status: "paid",
          daily_rate_snapshot: "500.00",
          ot_hourly_rate_snapshot: "75.00",
          fold_rate_snapshot: "10.00",
          total_days: "8.00",
          basic_pay: "4000.00",
          total_ot_hours: "0.00",
          ot_pay: "0.00",
          total_folds: "50.00",
          fold_commission: "500.00",
          gross_pay: "4500.00",
          total_additions: "0.00",
          total_deductions: "0.00",
          net_pay: "4500.00",
          daily_breakdown: [],
          linked_expense_id: 777,
          paid_at: "2026-12-16 00:00:00",
          notes: null,
        },
      ],
      // 6. Audit payslipPaid
      [],
      // 7. Audit expense.create
      [],
    ]);
    const auditQuery = makeAuditQuery(sql);
    const { updatePayslipStatus } = makePayrollHandlers({ sql, auditQuery });

    const okRes = await invokeHandler(updatePayslipStatus, {
      shopId: 2,
      params: { id: "99" },
      user: { id: 5, username: "maria", role: "manager" },
      body: {
        status: "paid",
        post_to_expenses: true,
        paid_date: "2026-12-16",
      },
    });

    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.payslip.status, "paid");
    assert.equal(okRes.body.payslip.linked_expense_id, 777);
    assert.equal(okRes.body.linked_expense.id, 777);
    assert.equal(
      okRes.body.linked_expense.notes,
      "Salary Ana Santos 2026-12-01 to 2026-12-15"
    );

    const auditCalls = sql.calls.filter((c) =>
      c.queryText.includes("INSERT INTO audit_log")
    );
    assert.equal(auditCalls.length, 2);
    assert.equal(auditCalls[0].values[4], ACTIONS.payroll.payslipPaid);
    assert.equal(auditCalls[1].values[4], ACTIONS.expense.create);
  });

  test("deletePayslip soft-deletes draft and detaches adjustments, rejecting finalized with 409", async () => {
    const finSql = createMockSql([
      [{ id: 99, shop_id: 2, user_id: 7, period_start: "2026-12-01", period_end: "2026-12-15", status: "finalized", net_pay: "1000.00", username: "ana", full_name: "Ana", role: "worker", manager_id: null }],
    ]);
    const finRes = await invokeHandler(
      makePayrollHandlers({ sql: finSql }).deletePayslip,
      {
        shopId: 2,
        params: { id: "99" },
        user: { id: 5, role: "manager" },
        body: { reason: "Oops" },
      }
    );
    assert.equal(finRes.statusCode, 409);

    const draftSql = createMockSql([
      [{ id: 99, shop_id: 2, user_id: 7, period_start: "2026-12-01", period_end: "2026-12-15", status: "draft", net_pay: "1000.00", username: "ana", full_name: "Ana", role: "worker", manager_id: null }],
      [{ id: 99, shop_id: 2, user_id: 7, period_start: "2026-12-01", period_end: "2026-12-15", status: "draft", daily_rate_snapshot: "500.00", ot_hourly_rate_snapshot: "0", fold_rate_snapshot: "0", net_pay: "1000.00" }],
      [{ id: 40 }, { id: 41 }],
      [],
    ]);
    const auditQuery = makeAuditQuery(draftSql);
    const delRes = await invokeHandler(
      makePayrollHandlers({ sql: draftSql, auditQuery }).deletePayslip,
      {
        shopId: 2,
        params: { id: "99" },
        user: { id: 5, username: "maria", role: "manager" },
        body: { reason: "Recalculate" },
      }
    );
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.body.deleted, true);
    assert.deepEqual(delRes.body.detached_adjustment_ids, [40, 41]);
    assert.match(draftSql.calls[2].queryText, /SET payslip_id = NULL/);
    assert.equal(draftSql.calls[3].values[4], ACTIONS.payroll.payslipDeleted);
  });

  test("getMyPayslips returns finalized/paid payslips across all shops with shop_name and attached adjustments", async () => {
    const sql = createMockSql([
      [
        {
          id: 101,
          shop_id: 1,
          shop_name: "Main Branch",
          user_id: 7,
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          status: "paid",
          daily_rate_snapshot: "500.00",
          ot_hourly_rate_snapshot: "75.00",
          fold_rate_snapshot: "10.00",
          total_days: "10.00",
          basic_pay: "5000.00",
          total_ot_hours: "0.00",
          ot_pay: "0.00",
          total_folds: "20.00",
          fold_commission: "200.00",
          gross_pay: "5200.00",
          total_additions: "0.00",
          total_deductions: "500.00",
          net_pay: "4700.00",
          daily_breakdown: [],
          linked_expense_id: 700,
          paid_at: "2026-12-16 00:00:00",
        },
        {
          id: 102,
          shop_id: 3,
          shop_name: "North Branch",
          user_id: 7,
          period_start: "2026-11-16",
          period_end: "2026-11-30",
          status: "finalized",
          daily_rate_snapshot: "500.00",
          ot_hourly_rate_snapshot: "75.00",
          fold_rate_snapshot: "10.00",
          total_days: "5.00",
          basic_pay: "2500.00",
          total_ot_hours: "0.00",
          ot_pay: "0.00",
          total_folds: "0.00",
          fold_commission: "0.00",
          gross_pay: "2500.00",
          total_additions: "0.00",
          total_deductions: "0.00",
          net_pay: "2500.00",
          daily_breakdown: [],
          linked_expense_id: null,
          paid_at: null,
        },
      ],
      [
        {
          id: 40,
          shop_id: 1,
          user_id: 7,
          adjustment_date: "2026-12-10",
          type: "cash_advance",
          amount: "500.00",
          notes: "CA",
          payslip_id: 101,
          linked_expense_id: null,
        },
      ],
    ]);

    const { getMyPayslips } = makePayrollHandlers({ sql });
    const res = await invokeHandler(getMyPayslips, {
      shopId: 1,
      user: { id: 7, role: "worker" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.payslips.length, 2);
    assert.equal(res.body.payslips[0].shop_name, "Main Branch");
    assert.equal(res.body.payslips[0].adjustments.length, 1);
    assert.equal(res.body.payslips[1].shop_name, "North Branch");
    assert.equal(res.body.payslips[1].adjustments.length, 0);
    // Must not filter payslips by shop_id
    assert.equal(/WHERE[\s\S]*p\.shop_id\s*=/.test(sql.calls[0].queryText), false);
    assert.match(sql.calls[0].queryText, /status IN \('finalized', 'paid'\)/);
  });
});
