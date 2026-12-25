import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { default: payrollRouter } = await import("./payroll.js");
const { makeCommissionHandlers } = await import(
  "../controllers/commissionsController.js"
);
const { makePayrollHandlers } = await import(
  "../controllers/payrollController.js"
);
const { ACTIONS } = await import("../utils/audit.js");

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

describe("commission routes guards", () => {
  test("all /commissions routes allow manager/super_admin and deny worker", () => {
    for (const [method, path] of [
      ["get", "/commissions"],
      ["post", "/commissions"],
      ["put", "/commissions/:id"],
      ["delete", "/commissions/:id"],
    ]) {
      const layer = routeLayerFor(payrollRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} missing`);
      const roleGuard = layer.route.stack[0].handle;
      assert.equal(
        invokeMiddleware(roleGuard, { user: { role: "worker" } }).statusCode,
        403
      );
      assert.equal(
        invokeMiddleware(roleGuard, { user: { role: "manager" } }).nextCalled,
        true
      );
      assert.equal(
        invokeMiddleware(roleGuard, { user: { role: "super_admin" } }).nextCalled,
        true
      );
    }
  });
});

describe("commissions controller CRUD", () => {
  test("lists commission types scoped to shop with service_count", async () => {
    const sql = createMockSql([
      [
        {
          id: 1,
          shop_id: 2,
          code: "fold",
          name: "Fold",
          unit_label: "fold",
          default_rate: "5.00",
          split_mode: "even_on_duty",
          is_active: true,
          sort_order: 1,
          service_count: 3,
        },
      ],
    ]);
    const handlers = makeCommissionHandlers({ sql });
    const res = await invokeHandler(handlers.listCommissionTypes, {
      shopId: 2,
      user: { id: 1, role: "super_admin" },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.commissions.length, 1);
    assert.equal(res.body.commissions[0].code, "fold");
    assert.equal(res.body.commissions[0].default_rate, 5);
    assert.equal(res.body.commissions[0].service_count, 3);
  });

  test("creates commission type and returns 409 on duplicate code", async () => {
    const sqlOk = createMockSql([
      [{ id: 7 }],
      [
        {
          id: 7,
          shop_id: 2,
          code: "pressing",
          name: "Pressing",
          unit_label: "pc",
          default_rate: "12.00",
          split_mode: "proportional_day_fraction",
          is_active: true,
          sort_order: 2,
        },
      ],
      [],
    ]);
    const auditEvents = [];
    const handlersOk = makeCommissionHandlers({
      sql: sqlOk,
      auditQuery: (_req, event) => {
        auditEvents.push(event);
        return Promise.resolve([]);
      },
    });

    const created = await invokeHandler(handlersOk.createCommissionType, {
      shopId: 2,
      user: { id: 9, role: "manager" },
      body: {
        name: "Pressing",
        unit_label: "pc",
        default_rate: 12,
        split_mode: "proportional_day_fraction",
      },
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.body.commission.code, "pressing");
    assert.equal(auditEvents[0].action, ACTIONS.payroll.commissionCreated);

    const dupErr = Object.assign(new Error("duplicate key"), { code: "23505" });
    const sqlDup = createMockSql([[{ id: 8 }]], dupErr);
    const handlersDup = makeCommissionHandlers({
      sql: sqlDup,
      auditQuery: () => Promise.resolve([]),
    });
    const dupRes = await invokeHandler(handlersDup.createCommissionType, {
      shopId: 2,
      user: { id: 9, role: "manager" },
      body: { name: "Pressing" },
    });
    assert.equal(dupRes.statusCode, 409);
  });

  test("toggles is_active and soft-deletes commission type", async () => {
    const sqlToggle = createMockSql([
      [
        {
          id: 7,
          shop_id: 2,
          code: "pressing",
          name: "Pressing",
          unit_label: "pc",
          default_rate: "12.00",
          split_mode: "even_on_duty",
          is_active: true,
        },
      ],
      [
        {
          id: 7,
          shop_id: 2,
          code: "pressing",
          name: "Pressing",
          unit_label: "pc",
          default_rate: "12.00",
          split_mode: "even_on_duty",
          is_active: false,
        },
      ],
      [],
    ]);
    const handlersToggle = makeCommissionHandlers({
      sql: sqlToggle,
      auditQuery: () => Promise.resolve([]),
    });
    const toggled = await invokeHandler(handlersToggle.updateCommissionType, {
      shopId: 2,
      params: { id: "7" },
      user: { id: 9, role: "manager" },
      body: { is_active: false },
    });
    assert.equal(toggled.statusCode, 200);
    assert.equal(toggled.body.commission.is_active, false);

    const sqlDel = createMockSql([
      [{ id: 7, code: "pressing", name: "Pressing", is_active: false }],
      [{ id: 7, code: "pressing", name: "Pressing", is_active: false }],
      [],
    ]);
    const handlersDel = makeCommissionHandlers({
      sql: sqlDel,
      auditQuery: () => Promise.resolve([]),
    });
    const deleted = await invokeHandler(handlersDel.deleteCommissionType, {
      shopId: 2,
      params: { id: "7" },
      user: { id: 9, role: "manager" },
      body: { reason: "Retired service" },
    });
    assert.equal(deleted.statusCode, 200);
    assert.equal(deleted.body.deleted, true);
  });
});

describe("multi-commission payslip preview", () => {
  test("computes itemized Fold + Pressing + manual Delivery commissions on preview", async () => {
    const sql = createMockSql([
      // 1. fetchTargetWorkerForWrite
      [{ id: 11, username: "rhod", full_name: "Rhod", role: "worker", is_active: true, manager_id: null }],
      // 2. profile + commission_types + worker_commission_rates
      [
        {
          daily_rate: "500.00",
          ot_hourly_rate: "62.50",
          fold_rate: "7.00",
          standard_shift_hours: "8.00",
          half_day_threshold_hours: "4.00",
          commission_types: [
            { id: 1, code: "fold", name: "Fold", unit_label: "fold", default_rate: 5, split_mode: "even_on_duty", is_active: true, sort_order: 1 },
            { id: 2, code: "pressing", name: "Pressing", unit_label: "pc", default_rate: 10, split_mode: "even_on_duty", is_active: true, sort_order: 2 },
            { id: 3, code: "delivery", name: "Delivery", unit_label: "trip", default_rate: 30, split_mode: "manual", is_active: true, sort_order: 3 },
          ],
          worker_commission_rates: [
            { commission_type_id: 1, code: "fold", rate: 7, is_enabled: true },
            { commission_type_id: 2, code: "pressing", rate: null, is_enabled: true },
            { commission_type_id: 3, code: "delivery", rate: 30, is_enabled: true },
          ],
        },
      ],
      // 3. allShopLogRows (Rhod + Ana, Ana has pressing disabled!)
      [
        {
          id: 100,
          shop_id: 2,
          user_id: 11,
          work_date: "2026-12-01",
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          commission_overrides: { delivery: 2 },
          disabled_commission_codes: [],
        },
        {
          id: 101,
          shop_id: 2,
          user_id: 12,
          work_date: "2026-12-01",
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          commission_overrides: {},
          disabled_commission_codes: ["pressing"],
        },
      ],
      // 4. serviceRows
      [
        {
          service_name: "Bundle",
          fold_count: 2,
          commissions: [
            { code: "fold", units_per_qty: 2 },
            { code: "pressing", units_per_qty: 1 },
          ],
        },
      ],
      // 5. openSaleRows
      [
        {
          work_date: "2026-12-01",
          items: [{ type: "service", service_name: "Bundle", qty: 4 }],
        },
      ],
      // 6. closedSaleRows
      [],
      // 7. overlapRows
      [],
      // 8. unsettledRows
      [],
    ]);

    const handlers = makePayrollHandlers({ sql });
    const res = await invokeHandler(handlers.previewPayslip, {
      shopId: 2,
      user: { id: 1, role: "super_admin" },
      body: {
        user_id: 11,
        period_start: "2026-12-01",
        period_end: "2026-12-15",
      },
    });

    assert.equal(res.statusCode, 200);
    // Fold: 8 units / 2 eligible = 4 * 7 = 28
    // Pressing: 4 units / 1 eligible (Ana disabled!) = 4 * 10 = 40
    // Delivery: manual override 2 * 30 = 60
    assert.equal(res.body.total_folds, 4);
    assert.equal(res.body.fold_commission, 28);
    assert.equal(res.body.total_commission, 128);
    assert.equal(res.body.gross_pay, 628); // 500 + 0 + 128
    assert.equal(res.body.commission_summary.length, 3);
    assert.equal(res.body.commission_rates_snapshot.length, 3);
    assert.equal(res.body.daily_breakdown[0].commissions.length, 3);
  });

  test("combines Fold service commission with paid Item Sales commission and excludes ₱0 freebies", async () => {
    const sql = createMockSql([
      // 1. fetchTargetWorkerForWrite
      [{ id: 11, username: "rhod", full_name: "Rhod", role: "worker", is_active: true, manager_id: null }],
      // 2. profile + commission_types + item_commissions + worker_commission_rates
      [
        {
          daily_rate: "500.00",
          ot_hourly_rate: "62.50",
          fold_rate: "5.00",
          standard_shift_hours: "8.00",
          half_day_threshold_hours: "4.00",
          commission_types: [
            { id: 1, code: "fold", name: "Fold", unit_label: "fold", default_rate: 5, split_mode: "even_on_duty", calc_mode: "per_unit_rate", is_active: true, sort_order: 1 },
            { id: 2, code: "item_sales", name: "Item Sales", unit_label: "₱", default_rate: 1, split_mode: "even_on_duty", calc_mode: "fixed_amount", is_active: true, sort_order: 2 },
          ],
          item_commissions: [
            { item_name: "[Detergent] Ariel", commission_amount: 3 },
          ],
          worker_commission_rates: [
            { commission_type_id: 1, code: "fold", rate: 5, is_enabled: true },
            { commission_type_id: 2, code: "item_sales", rate: null, is_enabled: true },
          ],
        },
      ],
      // 3. allShopLogRows (2 workers both eligible)
      [
        {
          id: 100,
          shop_id: 2,
          user_id: 11,
          work_date: "2026-12-01",
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          commission_overrides: {},
          disabled_commission_codes: [],
        },
        {
          id: 101,
          shop_id: 2,
          user_id: 12,
          work_date: "2026-12-01",
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          commission_overrides: {},
          disabled_commission_codes: [],
        },
      ],
      // 4. serviceRows
      [
        {
          service_name: "Full Service",
          fold_count: 2,
          commissions: [{ code: "fold", units_per_qty: 2 }],
        },
      ],
      // 5. openSaleRows (2 loads = 4 folds; 4 paid Ariel = ₱12; 2 free Ariel = ₱0 excluded!)
      [
        {
          work_date: "2026-12-01",
          items: [
            { type: "service", service_name: "Full Service", qty: 2 },
            { type: "item", item_name: "[Detergent] Ariel", qty: 4, price: 25, commission_amount: 3 },
            { type: "item", item_name: "[Detergent] Ariel", qty: 2, price: 0, commission_amount: 3 },
          ],
        },
      ],
      // 6. closedSaleRows
      [],
      // 7. overlapRows
      [],
      // 8. unsettledRows
      [],
    ]);

    const handlers = makePayrollHandlers({ sql });
    const res = await invokeHandler(handlers.previewPayslip, {
      shopId: 2,
      user: { id: 1, role: "super_admin" },
      body: {
        user_id: 11,
        period_start: "2026-12-01",
        period_end: "2026-12-15",
      },
    });

    assert.equal(res.statusCode, 200);
    // Fold: 4 / 2 = 2 * 5 = ₱10
    // Item Sales: ₱12 / 2 = ₱6
    assert.equal(res.body.fold_commission, 10);
    assert.equal(res.body.total_commission, 16);
    assert.equal(res.body.gross_pay, 516);
    const itemSummary = res.body.commission_summary.find((c) => c.code === "item_sales");
    assert.equal(itemSummary.calc_mode, "fixed_amount");
    assert.equal(itemSummary.total_amount, 6);
  });
});
