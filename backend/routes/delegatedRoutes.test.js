import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { default: auditRouter } = await import("./audit.js");
const { default: salesDatesRouter } = await import("./salesDates.js");
const { default: teamRouter } = await import("./team.js");
const { makeGetAuditLog } = await import("../controllers/auditController.js");
const { makeCorrectSaleDates } = await import("../utils/saleDateCorrection.js");
const { makeTeamWorkersHandlers } = await import(
  "../controllers/teamWorkersController.js"
);
const { ACTIONS } = await import("../utils/audit.js");
const { PERMISSIONS, MANAGER_DEFAULT_PERMISSIONS } = await import(
  "../utils/permissions.js"
);
const { app } = await import("../server.js");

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

const createMockSql = (scriptedResults = [], txResult = null) => {
  const calls = [];
  let cursor = 0;

  const sql = (strings, ...values) => {
    const queryText = strings.join("?");
    const entry = { queryText, values };
    calls.push(entry);
    const result = scriptedResults[cursor++];
    if (result instanceof Error) {
      return Promise.reject(result);
    }
    return Promise.resolve(result ?? []);
  };

  sql.transaction = async (queries) => {
    const resolved = await Promise.all(queries);
    if (txResult instanceof Error) throw txResult;
    if (Array.isArray(txResult)) return txResult;
    return resolved;
  };

  sql.calls = calls;
  return sql;
};

const createAuditTracker = () => {
  const events = [];
  const auditQuery = (req, event) => {
    events.push({ shopId: req.shopId, event });
    return Promise.resolve({ __audit: true, event });
  };
  return { events, auditQuery };
};

const assertPermissionGuard = (guard, requiredPermission) => {
  const worker = invokeMiddleware(guard, {
    user: { id: 1, role: "worker", permissions: [] },
  });
  assert.equal(worker.nextCalled, false);
  assert.equal(worker.statusCode, 403);

  const managerDefault = invokeMiddleware(guard, {
    user: { id: 2, role: "manager", permissions: [...MANAGER_DEFAULT_PERMISSIONS] },
  });
  assert.equal(managerDefault.nextCalled, false);
  assert.equal(managerDefault.statusCode, 403);

  const legacyManager = invokeMiddleware(guard, {
    user: { id: 2, role: "manager" },
  });
  assert.equal(legacyManager.nextCalled, false);
  assert.equal(legacyManager.statusCode, 403);

  const managerGranted = invokeMiddleware(guard, {
    user: { id: 2, role: "manager", permissions: [requiredPermission] },
  });
  assert.equal(managerGranted.nextCalled, true);

  const superAdmin = invokeMiddleware(guard, {
    user: { id: 3, role: "super_admin", permissions: [] },
  });
  assert.equal(superAdmin.nextCalled, true);
};

describe("delegated routes & server mounting", () => {
  test("GET /api/audit is guarded by audit.view", () => {
    const layer = routeLayerFor(auditRouter, "get", "/");
    assert.ok(layer, "GET / must exist on auditRouter");
    assert.equal(layer.route.stack.length, 2);
    assertPermissionGuard(layer.route.stack[0].handle, PERMISSIONS.AUDIT_VIEW);
  });

  test("PATCH /api/sales/:table/:id/dates is guarded by sales.correct_dates", () => {
    const layer = routeLayerFor(salesDatesRouter, "patch", "/:table/:id/dates");
    assert.ok(layer, "PATCH /:table/:id/dates must exist on salesDatesRouter");
    assert.equal(layer.route.stack.length, 2);
    assertPermissionGuard(layer.route.stack[0].handle, PERMISSIONS.SALES_CORRECT_DATES);
  });

  test("all /api/team/workers/* routes are guarded by workers.manage", () => {
    const expected = [
      ["get", "/workers"],
      ["get", "/workers/clock-in-candidates"],
      ["post", "/workers"],
      ["put", "/workers/:id"],
      ["put", "/workers/:id/kiosk-workers"],
      ["post", "/workers/:id/deactivate"],
      ["post", "/workers/:id/reactivate"],
      ["post", "/workers/:id/reset-password"],
    ];

    for (const [method, path] of expected) {
      const layer = routeLayerFor(teamRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} must exist on teamRouter`);
      assert.equal(layer.route.stack.length, 2);
      assertPermissionGuard(layer.route.stack[0].handle, PERMISSIONS.WORKERS_MANAGE);
    }
  });

  test("delegated routers mount on shop-scoped prefixes before /api, never under /api/admin", () => {
    const routerMounts = app._router.stack
      .filter((layer) => layer.name === "router")
      .map((layer) => layer.regexp?.source ?? "");

    const auditIdx = routerMounts.findIndex((s) => s.includes("\\/api\\/audit"));
    const salesIdx = routerMounts.findIndex((s) => s.includes("\\/api\\/sales"));
    const teamIdx = routerMounts.findIndex((s) => s.includes("\\/api\\/team"));
    const catchAllApiIdx = routerMounts.findIndex((s) => s === "^\\/api\\/?(?=\\/|$)");

    assert.ok(auditIdx >= 0, "/api/audit must be mounted");
    assert.ok(salesIdx >= 0, "/api/sales must be mounted");
    assert.ok(teamIdx >= 0, "/api/team must be mounted");
    assert.ok(catchAllApiIdx >= 0, "/api catch-all must be mounted");
    assert.ok(auditIdx < catchAllApiIdx);
    assert.ok(salesIdx < catchAllApiIdx);
    assert.ok(teamIdx < catchAllApiIdx);
  });
});

describe("auditController.getShopAuditLog", () => {
  test("requires req.shopId and valid date range", async () => {
    const sql = createMockSql();
    const handler = makeGetAuditLog(sql, { shopScoped: true });

    const missingShop = await invokeHandler(handler, {
      query: { from: "2026-12-01", to: "2026-12-10" },
    });
    assert.equal(missingShop.statusCode, 400);
    assert.equal(sql.calls.length, 0);

    const missingRange = await invokeHandler(handler, {
      shopId: 4,
      query: { from: "2026-12-01" },
    });
    assert.equal(missingRange.statusCode, 400);
    assert.equal(sql.calls.length, 0);
  });

  test("hard-pins shop_id = req.shopId on both events and distinct actions queries, ignoring query.shop_id", async () => {
    const sql = createMockSql([
      [
        {
          id: 42,
          occurred_at: "2026-12-10 08:00:00.000",
          actor_user_id: 2,
          actor_username: "mgr1",
          actor_role: "manager",
          shop_id: 7,
          action: "sale.create",
          entity_type: "open_sale",
          entity_id: 11,
          entity_label: "INV-0011",
          changes: null,
          ip_address: "127.0.0.1",
        },
      ],
      [{ action: "sale.create" }, { action: "sale.pay" }],
    ]);
    const handler = makeGetAuditLog(sql, { shopScoped: true });

    const res = await invokeHandler(handler, {
      shopId: 7,
      query: {
        from: "2026-12-01",
        to: "2026-12-15",
        shop_id: "999",
        limit: "1",
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.events.length, 1);
    assert.deepEqual(res.body.actions, ["sale.create", "sale.pay"]);
    assert.equal(res.body.next_cursor, "2026-12-10 08:00:00.000|42");

    assert.equal(sql.calls.length, 2);
    const [eventsQuery, actionsQuery] = sql.calls;

    // Must hard-pin shop_id = req.shopId (7) and ignore query.shop_id (999)
    assert.match(eventsQuery.queryText, /AND shop_id = \?::int/);
    assert.doesNotMatch(eventsQuery.queryText, /IS NULL OR shop_id/);
    assert.ok(eventsQuery.values.includes(7));
    assert.ok(!eventsQuery.values.includes(999));

    assert.match(actionsQuery.queryText, /AND shop_id = \?::int/);
    assert.ok(actionsQuery.values.includes(7));
    assert.ok(!actionsQuery.values.includes(999));
  });

  test("global getAuditLog still respects nullable query.shop_id", async () => {
    const sql = createMockSql([[], []]);
    const handler = makeGetAuditLog(sql, { shopScoped: false });

    const res = await invokeHandler(handler, {
      query: { from: "2026-12-01", to: "2026-12-15", shop_id: "5" },
    });

    assert.equal(res.statusCode, 200);
    assert.match(sql.calls[0].queryText, /IS NULL OR shop_id\s*=\s*\?::int/);
    assert.ok(sql.calls[0].values.includes(5));
    assert.doesNotMatch(sql.calls[1].queryText, /shop_id\s*=/);
  });
});

describe("salesDatesController.correctShopSaleDates", () => {
  test("pins SELECT and UPDATE to req.shopId and returns 404 for another shop's sale", async () => {
    const sql = createMockSql([[]]);
    const { events, auditQuery } = createAuditTracker();
    const handler = makeCorrectSaleDates({
      db: sql,
      writeAudit: auditQuery,
      shopScoped: true,
      action: ACTIONS.sale.dateCorrected,
    });

    const res = await invokeHandler(handler, {
      shopId: 3,
      params: { table: "closed", id: "88" },
      body: { created_at: "2026-12-01 10:00:00" },
    });

    assert.equal(res.statusCode, 404);
    assert.equal(sql.calls.length, 1);
    assert.match(sql.calls[0].queryText, /shop_id = \?/);
    assert.match(sql.calls[0].queryText, /deleted_at IS NULL/);
    assert.deepEqual(sql.calls[0].values, [88, 3]);
    assert.equal(events.length, 0);
  });

  test("rejects invalid table (400), invalid date rules (400), and updates closed_sales transactionally", async () => {
    const { events, auditQuery } = createAuditTracker();

    // Unknown table -> 400 before any SQL
    const badTableSql = createMockSql();
    const badTableRes = await invokeHandler(
      makeCorrectSaleDates({ db: badTableSql, writeAudit: auditQuery, shopScoped: true }),
      { shopId: 2, params: { table: "users", id: "1" }, body: {} }
    );
    assert.equal(badTableRes.statusCode, 400);
    assert.equal(badTableSql.calls.length, 0);

    // Invalid date ordering (paid_at before created_at) -> 400 and no UPDATE
    const badDateSql = createMockSql([
      [
        {
          id: 12,
          shop_id: 2,
          invoice_number: "INV-0012",
          created_at: new Date("2026-12-05T10:00:00.000Z"),
          paid_at: new Date("2026-12-05T12:00:00.000Z"),
        },
      ],
    ]);
    const badDateRes = await invokeHandler(
      makeCorrectSaleDates({ db: badDateSql, writeAudit: auditQuery, shopScoped: true }),
      {
        shopId: 2,
        params: { table: "closed", id: "12" },
        body: { paid_at: "2026-12-05T09:00:00.000Z" },
      }
    );
    assert.equal(badDateRes.statusCode, 400);
    assert.equal(badDateSql.calls.length, 1);

    // Valid correction -> transactional UPDATE + auditQuery
    const updatedRow = {
      id: 12,
      shop_id: 2,
      invoice_number: "INV-0012",
      created_at: new Date("2026-12-04T10:00:00.000Z"),
      paid_at: new Date("2026-12-05T12:00:00.000Z"),
    };
    const okSql = createMockSql([
      [
        {
          id: 12,
          shop_id: 2,
          invoice_number: "INV-0012",
          created_at: new Date("2026-12-05T10:00:00.000Z"),
          paid_at: new Date("2026-12-05T12:00:00.000Z"),
        },
      ],
      [updatedRow],
    ]);
    const okRes = await invokeHandler(
      makeCorrectSaleDates({
        db: okSql,
        writeAudit: auditQuery,
        shopScoped: true,
        action: ACTIONS.sale.dateCorrected,
      }),
      {
        shopId: 2,
        user: { id: 9, username: "mgr", role: "manager" },
        params: { table: "closed", id: "12" },
        body: { created_at: "2026-12-04T10:00:00.000Z" },
      }
    );

    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.id, 12);
    assert.match(okSql.calls[1].queryText, /UPDATE closed_sales/);
    assert.match(okSql.calls[1].queryText, /shop_id = \? AND deleted_at IS NULL/);
    assert.equal(events.length, 1);
    assert.equal(events[0].event.action, ACTIONS.sale.dateCorrected);
    assert.equal(events[0].event.shop_id, 2);

    // Valid open_sales correction -> pins shop_id and sets entity_type = open_sale
    const openSql = createMockSql([
      [
        {
          id: 19,
          shop_id: 2,
          invoice_number: "INV-0019",
          created_at: new Date("2026-12-05T10:00:00.000Z"),
          paid_at: null,
        },
      ],
      [
        {
          id: 19,
          shop_id: 2,
          invoice_number: "INV-0019",
          created_at: new Date("2026-12-04T09:00:00.000Z"),
          paid_at: null,
        },
      ],
    ]);
    const openRes = await invokeHandler(
      makeCorrectSaleDates({
        db: openSql,
        writeAudit: auditQuery,
        shopScoped: true,
        action: ACTIONS.sale.dateCorrected,
      }),
      {
        shopId: 2,
        user: { id: 9, username: "mgr", role: "manager" },
        params: { table: "open", id: "19" },
        body: { created_at: "2026-12-04T09:00:00.000Z" },
      }
    );
    assert.equal(openRes.statusCode, 200);
    assert.match(openSql.calls[0].queryText, /FROM open_sales/);
    assert.match(openSql.calls[1].queryText, /UPDATE open_sales/);
    assert.match(openSql.calls[1].queryText, /shop_id = \? AND deleted_at IS NULL/);
    assert.equal(events[1].event.entity_type, "open_sale");
    assert.equal(events[1].event.shop_id, 2);
  });
});

describe("teamWorkersController", () => {
  const fastDeps = {
    hash: async (pw) => `hashed:${pw}`,
  };

  test("listWorkers filters by req.shopId + manager ownership for manager, all for super_admin, and strips sensitive fields", async () => {
    const sqlMgr = createMockSql([
      [
        {
          id: 15,
          username: "worker1",
          full_name: "Worker One",
          role: "worker",
          is_active: true,
          must_change_password: false,
          last_login_at: null,
          manager_id: 2,
          shop_ids: [1, 99],
          password_hash: "secret-hash",
          token_version: 5,
        },
      ],
    ]);
    const { auditQuery } = createAuditTracker();
    const hMgr = makeTeamWorkersHandlers(sqlMgr, auditQuery, fastDeps);

    const resMgr = await invokeHandler(hMgr.listWorkers, {
      shopId: 1,
      user: { id: 2, role: "manager", shops: [1] },
    });
    assert.equal(resMgr.statusCode, 200);
    assert.equal(resMgr.body.length, 1);
    assert.equal("password_hash" in resMgr.body[0], false);
    assert.equal("token_version" in resMgr.body[0], false);
    assert.equal(resMgr.body[0].manager_id, 2);
    // Shop IDs outside manager's assigned shops are filtered out
    assert.deepEqual(resMgr.body[0].shop_ids, [1]);
    assert.equal(sqlMgr.calls[0].values[0], 1);
    assert.equal(sqlMgr.calls[0].values[1], false);
    assert.equal(sqlMgr.calls[0].values[2], 2);

    const sqlAdmin = createMockSql([[]]);
    const hAdmin = makeTeamWorkersHandlers(sqlAdmin, auditQuery, fastDeps);
    const resAdmin = await invokeHandler(hAdmin.listWorkers, {
      shopId: 1,
      user: { id: 99, role: "super_admin", shops: [1, 2] },
    });
    assert.equal(resAdmin.statusCode, 200);
    assert.equal(sqlAdmin.calls[0].values[1], true);
  });

  test("createWorker refuses non-worker role (403), forces worker + req.shopId + manager_id, and audits", async () => {
    const { events, auditQuery } = createAuditTracker();

    for (const badRole of ["manager", "super_admin", "admin"]) {
      const sql = createMockSql();
      const { createWorker } = makeTeamWorkersHandlers(sql, auditQuery, fastDeps);
      const res = await invokeHandler(createWorker, {
        shopId: 4,
        user: { id: 10, username: "mgr", role: "manager", shops: [4] },
        body: {
          username: "escalate",
          full_name: "Try Escalate",
          password: "password123",
          role: badRole,
        },
      });
      assert.equal(res.statusCode, 403);
      assert.equal(sql.calls.length, 0);
    }

    const sqlOk = createMockSql([
      [{ id: 31 }],
      [
        {
          id: 31,
          username: "ana",
          full_name: "Ana Reyes",
          role: "worker",
          is_active: true,
          must_change_password: true,
          last_login_at: null,
          manager_id: 10,
          password_hash: "hashed:secret123",
          token_version: 1,
        },
      ],
      [],
    ]);
    const { createWorker } = makeTeamWorkersHandlers(sqlOk, auditQuery, fastDeps);
    const okRes = await invokeHandler(createWorker, {
      shopId: 4,
      user: { id: 10, username: "mgr", role: "manager", shops: [4] },
      body: {
        username: "  Ana ",
        full_name: "Ana Reyes",
        password: "secret123",
        shop_ids: [4, 999], // must be ignored in favor of req.shopId only
      },
    });

    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.username, "ana");
    assert.equal(okRes.body.role, "worker");
    assert.equal(okRes.body.manager_id, 10);
    assert.equal(okRes.body.must_change_password, true);
    assert.deepEqual(okRes.body.shop_ids, [4]);
    assert.equal("password_hash" in okRes.body, false);
    assert.equal("token_version" in okRes.body, false);

    // user_shops insert only assigns to req.shopId (4)
    const userShopInsert = sqlOk.calls[2];
    assert.match(userShopInsert.queryText, /INSERT INTO user_shops/);
    assert.deepEqual(userShopInsert.values, [31, 4]);

    assert.equal(events.length, 1);
    assert.equal(events[0].event.action, ACTIONS.user.create);
    assert.equal(events[0].event.shop_id, 4);
  });

  test("enforces 403 on manager/super_admin target and 404 on other-shop or other-manager worker", async () => {
    const { auditQuery } = createAuditTracker();

    // Target is manager -> 403
    const sqlMgrTarget = createMockSql([
      [{ id: 50, username: "m2", role: "manager", in_shop: true, manager_id: null, shop_ids: [1] }],
    ]);
    const r1 = await invokeHandler(
      makeTeamWorkersHandlers(sqlMgrTarget, auditQuery, fastDeps).updateWorker,
      {
        shopId: 1,
        user: { id: 10, role: "manager", shops: [1] },
        params: { id: "50" },
        body: { full_name: "Hacked" },
      }
    );
    assert.equal(r1.statusCode, 403);

    // Target is super_admin (not even in user_shops) -> still 403
    const sqlAdminTarget = createMockSql([
      [{ id: 1, username: "root", role: "super_admin", in_shop: false, manager_id: null, shop_ids: [] }],
    ]);
    const r2 = await invokeHandler(
      makeTeamWorkersHandlers(sqlAdminTarget, auditQuery, fastDeps).deactivateWorker,
      {
        shopId: 1,
        user: { id: 10, role: "manager", shops: [1] },
        params: { id: "1" },
      }
    );
    assert.equal(r2.statusCode, 403);

    // Target is worker in another shop -> 404
    const sqlOtherShop = createMockSql([
      [{ id: 60, username: "w2", role: "worker", in_shop: false, manager_id: 10, shop_ids: [2] }],
    ]);
    const r3 = await invokeHandler(
      makeTeamWorkersHandlers(sqlOtherShop, auditQuery, fastDeps).resetWorkerPassword,
      {
        shopId: 1,
        user: { id: 10, role: "manager", shops: [1] },
        params: { id: "60" },
        body: { password: "newpassword123" },
      }
    );
    assert.equal(r3.statusCode, 404);

    // Target is worker in same shop but owned by another manager -> 404 for manager
    const sqlOtherManager = createMockSql([
      [{ id: 61, username: "w3", role: "worker", in_shop: true, manager_id: 77, shop_ids: [1] }],
    ]);
    const r4 = await invokeHandler(
      makeTeamWorkersHandlers(sqlOtherManager, auditQuery, fastDeps).updateWorker,
      {
        shopId: 1,
        user: { id: 10, role: "manager", shops: [1] },
        params: { id: "61" },
        body: { full_name: "Nope" },
      }
    );
    assert.equal(r4.statusCode, 404);

    // Same worker IS editable by super_admin
    const sqlSuperOverrides = createMockSql([
      [
        {
          id: 61,
          username: "w3",
          full_name: "Old Name",
          role: "worker",
          is_active: true,
          must_change_password: false,
          last_login_at: null,
          in_shop: true,
          manager_id: 77,
          shop_ids: [1],
        },
      ],
      [
        {
          id: 61,
          username: "w3",
          full_name: "New Name",
          role: "worker",
          is_active: true,
          must_change_password: false,
          last_login_at: null,
          manager_id: 77,
        },
      ],
    ]);
    const r5 = await invokeHandler(
      makeTeamWorkersHandlers(sqlSuperOverrides, auditQuery, fastDeps).updateWorker,
      {
        shopId: 1,
        user: { id: 1, role: "super_admin", shops: [1] },
        params: { id: "61" },
        body: { full_name: "New Name" },
      }
    );
    assert.equal(r5.statusCode, 200);
    assert.equal(r5.body.full_name, "New Name");
  });

  test("updateWorker refuses role/username changes and updates full_name with audit", async () => {
    const { events, auditQuery } = createAuditTracker();
    const target = {
      id: 20,
      username: "worker20",
      full_name: "Old",
      role: "worker",
      is_active: true,
      must_change_password: false,
      last_login_at: null,
      in_shop: true,
      manager_id: 10,
      shop_ids: [3],
    };

    const rRole = await invokeHandler(
      makeTeamWorkersHandlers(createMockSql([[target]]), auditQuery, fastDeps).updateWorker,
      {
        shopId: 3,
        user: { id: 10, role: "manager", shops: [3] },
        params: { id: "20" },
        body: { full_name: "New", role: "manager" },
      }
    );
    assert.equal(rRole.statusCode, 403);

    const rUser = await invokeHandler(
      makeTeamWorkersHandlers(createMockSql([[target]]), auditQuery, fastDeps).updateWorker,
      {
        shopId: 3,
        user: { id: 10, role: "manager", shops: [3] },
        params: { id: "20" },
        body: { username: "renamed" },
      }
    );
    assert.equal(rUser.statusCode, 400);

    const sqlOk = createMockSql([
      [target],
      [{ ...target, full_name: "Updated Name" }],
    ]);
    const rOk = await invokeHandler(
      makeTeamWorkersHandlers(sqlOk, auditQuery, fastDeps).updateWorker,
      {
        shopId: 3,
        user: { id: 10, role: "manager", shops: [3] },
        params: { id: "20" },
        body: { full_name: "Updated Name" },
      }
    );
    assert.equal(rOk.statusCode, 200);
    assert.equal(rOk.body.full_name, "Updated Name");
    assert.equal(events[0].event.action, ACTIONS.user.update);
    assert.equal(events[0].event.shop_id, 3);
  });

  test("deactivate/reactivate/reset-password bump token_version and write shop-scoped audit", async () => {
    const { events, auditQuery } = createAuditTracker();
    const activeWorker = {
      id: 25,
      username: "worker25",
      full_name: "Worker 25",
      role: "worker",
      is_active: true,
      must_change_password: false,
      last_login_at: null,
      in_shop: true,
      manager_id: null,
      shop_ids: [2],
    };

    const sqlDeact = createMockSql([
      [activeWorker],
      [{ ...activeWorker, is_active: false }],
    ]);
    const rDeact = await invokeHandler(
      makeTeamWorkersHandlers(sqlDeact, auditQuery, fastDeps).deactivateWorker,
      {
        shopId: 2,
        user: { id: 10, role: "manager", shops: [2] },
        params: { id: "25" },
      }
    );
    assert.equal(rDeact.statusCode, 200);
    assert.equal(rDeact.body.is_active, false);
    assert.match(sqlDeact.calls[1].queryText, /token_version = token_version \+ 1/);
    assert.equal(events[0].event.action, ACTIONS.user.deactivate);
    assert.equal(events[0].event.shop_id, 2);

    const sqlReact = createMockSql([
      [{ ...activeWorker, is_active: false }],
      [activeWorker],
    ]);
    const rReact = await invokeHandler(
      makeTeamWorkersHandlers(sqlReact, auditQuery, fastDeps).reactivateWorker,
      {
        shopId: 2,
        user: { id: 10, role: "manager", shops: [2] },
        params: { id: "25" },
      }
    );
    assert.equal(rReact.statusCode, 200);
    assert.equal(rReact.body.is_active, true);
    assert.doesNotMatch(sqlReact.calls[1].queryText, /token_version/);
    assert.equal(events[1].event.action, ACTIONS.user.reactivate);
    assert.equal(events[1].event.shop_id, 2);

    // Short password rejected with 400
    const rBadPw = await invokeHandler(
      makeTeamWorkersHandlers(createMockSql([[activeWorker]]), auditQuery, fastDeps)
        .resetWorkerPassword,
      {
        shopId: 2,
        user: { id: 10, role: "manager", shops: [2] },
        params: { id: "25" },
        body: { password: "short" },
      }
    );
    assert.equal(rBadPw.statusCode, 400);

    const sqlReset = createMockSql([[activeWorker], []]);
    const rReset = await invokeHandler(
      makeTeamWorkersHandlers(sqlReset, auditQuery, fastDeps).resetWorkerPassword,
      {
        shopId: 2,
        user: { id: 10, role: "manager", shops: [2] },
        params: { id: "25" },
        body: { password: "new-password-123" },
      }
    );
    assert.equal(rReset.statusCode, 200);
    assert.match(sqlReset.calls[1].queryText, /must_change_password = TRUE/);
    assert.match(sqlReset.calls[1].queryText, /token_version = token_version \+ 1/);
    assert.equal(events[2].event.action, ACTIONS.user.passwordReset);
    assert.equal(events[2].event.shop_id, 2);
    assert.equal(events[2].event.changes, null);
  });

  test("listClockInCandidates and setWorkerKioskWorkers enforce scoping, validation, and audit", async () => {
    const { events, auditQuery } = createAuditTracker();

    const candSql = createMockSql([
      [
        { id: 3, username: "rhod", full_name: "Rhod", is_active: true },
        { id: 4, username: "jolly", full_name: "Jolly", is_active: true },
      ],
    ]);
    const candRes = await invokeHandler(
      makeTeamWorkersHandlers(candSql, auditQuery).listClockInCandidates,
      { shopId: 1, user: { id: 5, role: "manager", shops: [1] } }
    );
    assert.equal(candRes.statusCode, 200);
    assert.equal(candRes.body.length, 2);
    assert.equal(candSql.calls[0].queryText.includes("user_shops"), false);

    const kioskWorker = {
      id: 2,
      username: "spincredible-shop",
      full_name: "Spincredible Shop",
      role: "worker",
      is_active: true,
      must_change_password: false,
      last_login_at: null,
      manager_id: null,
      in_shop: true,
      shop_ids: [1],
    };

    // Out-of-shop target -> 404
    const outRes = await invokeHandler(
      makeTeamWorkersHandlers(
        createMockSql([[{ ...kioskWorker, in_shop: false }]]),
        auditQuery
      ).setWorkerKioskWorkers,
      {
        shopId: 1,
        user: { id: 5, role: "manager", shops: [1] },
        params: { id: "2" },
        body: { worker_ids: [3] },
      }
    );
    assert.equal(outRes.statusCode, 404);

    // Non-worker target -> 403
    const nwRes = await invokeHandler(
      makeTeamWorkersHandlers(
        createMockSql([[{ ...kioskWorker, role: "manager" }]]),
        auditQuery
      ).setWorkerKioskWorkers,
      {
        shopId: 1,
        user: { id: 5, role: "manager", shops: [1] },
        params: { id: "2" },
        body: { worker_ids: [3] },
      }
    );
    assert.equal(nwRes.statusCode, 403);

    // Self-inclusion -> 400
    const selfRes = await invokeHandler(
      makeTeamWorkersHandlers(createMockSql([[kioskWorker]]), auditQuery)
        .setWorkerKioskWorkers,
      {
        shopId: 1,
        user: { id: 5, role: "manager", shops: [1] },
        params: { id: "2" },
        body: { worker_ids: [2, 3] },
      }
    );
    assert.equal(selfRes.statusCode, 400);

    // Manager trying to assign a worker owned by another manager -> 403
    const foreignRes = await invokeHandler(
      makeTeamWorkersHandlers(
        createMockSql([
          [kioskWorker],
          [{ id: 3, role: "worker", manager_id: 99 }],
        ]),
        auditQuery
      ).setWorkerKioskWorkers,
      {
        shopId: 1,
        user: { id: 5, role: "manager", shops: [1] },
        params: { id: "2" },
        body: { worker_ids: [3] },
      }
    );
    assert.equal(foreignRes.statusCode, 403);

    // Valid save -> 200 + transactional audit
    const okSql = createMockSql([
      [kioskWorker],
      [
        { id: 3, role: "worker", manager_id: null },
        { id: 4, role: "worker", manager_id: 5 },
      ],
      [{ worker_user_id: 3 }],
      [],
      [],
      [],
    ]);
    const okRes = await invokeHandler(
      makeTeamWorkersHandlers(okSql, auditQuery).setWorkerKioskWorkers,
      {
        shopId: 1,
        user: { id: 5, role: "manager", shops: [1] },
        params: { id: "2" },
        body: { worker_ids: [4, 3] },
      }
    );
    assert.equal(okRes.statusCode, 200);
    assert.deepEqual(okRes.body.kiosk_worker_ids, [3, 4]);
    assert.equal(events.length, 1);
    assert.equal(events[0].event.action, ACTIONS.user.kioskWorkersChanged);
    assert.equal(events[0].event.shop_id, 1);
    assert.deepEqual(events[0].event.changes, {
      before: { worker_ids: [3] },
      after: { worker_ids: [3, 4] },
    });
  });
});
