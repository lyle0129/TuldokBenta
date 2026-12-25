import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { default: schedulesRouter } = await import("./schedules.js");
const { makeScheduleHandlers } = await import(
  "../controllers/schedulesController.js"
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

const createMockSql = (scriptedResults = [], txResult = null) => {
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
    if (txResult instanceof Error) throw txResult;
    if (Array.isArray(txResult)) return txResult;
    return resolved;
  };

  sql.calls = calls;
  return sql;
};

describe("schedules route guards", () => {
  test("GET / and PUT /bulk allow manager and super_admin, deny worker", () => {
    for (const [method, path] of [
      ["get", "/"],
      ["put", "/bulk"],
    ]) {
      const layer = routeLayerFor(schedulesRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} must exist`);
      const guard = layer.route.stack[0].handle;

      assert.equal(
        invokeMiddleware(guard, { user: { id: 1, role: "manager" } }).nextCalled,
        true
      );
      assert.equal(
        invokeMiddleware(guard, { user: { id: 2, role: "super_admin" } }).nextCalled,
        true
      );
      assert.equal(
        invokeMiddleware(guard, { user: { id: 3, role: "worker" } }).statusCode,
        403
      );
      assert.equal(invokeMiddleware(guard, {}).statusCode, 403);
    }
  });

  test("GET /mine allows worker, manager, and super_admin, denies missing/unknown role", () => {
    const layer = routeLayerFor(schedulesRouter, "get", "/mine");
    assert.ok(layer, "GET /mine must exist");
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

describe("schedulesController.listSchedules", () => {
  test("rejects invalid month parameter with 400", async () => {
    const sql = createMockSql();
    const { listSchedules } = makeScheduleHandlers({ sql });

    for (const badMonth of ["", "2026-13", "2026-00", "2026/12", "invalid"]) {
      const res = await invokeHandler(listSchedules, {
        shopId: 1,
        user: { id: 2, role: "manager" },
        query: { month: badMonth },
      });
      assert.equal(res.statusCode, 400);
    }
    assert.equal(sql.calls.length, 0);
  });

  test("defaults omitted month to current month and filters schedules to workers in manager scope", async () => {
    const sql = createMockSql([
      [
        {
          user_id: 10,
          username: "ana",
          full_name: "Ana Santos",
          role: "worker",
          is_active: true,
          manager_id: null,
        },
        {
          user_id: 11,
          username: "ben",
          full_name: "Ben Cruz",
          role: "worker",
          is_active: true,
          manager_id: 5,
        },
      ],
      [
        {
          id: 100,
          shop_id: 3,
          user_id: 10,
          duty_date: "2026-12-01",
          shift_label: "Full Day",
          start_time: "08:00:00",
          end_time: "17:00:00",
          notes: "Open till",
          created_by: 5,
        },
        // Out-of-scope worker returned by mock DB should be filtered out in JS as well
        {
          id: 101,
          shop_id: 3,
          user_id: 99,
          duty_date: "2026-12-01",
          shift_label: "Closing",
          start_time: null,
          end_time: null,
          notes: null,
          created_by: 9,
        },
      ],
    ]);

    const { listSchedules } = makeScheduleHandlers({
      sql,
      now: () => new Date("2026-12-14T10:00:00Z"),
    });

    const res = await invokeHandler(listSchedules, {
      shopId: 3,
      user: { id: 5, role: "manager" },
      query: {},
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.month, "2026-12");
    assert.equal(res.body.start_date, "2026-12-01");
    assert.equal(res.body.end_date, "2026-12-31");
    assert.equal(res.body.days_in_month, 31);
    assert.equal(res.body.workers.length, 2);
    assert.equal(res.body.schedules.length, 1);
    assert.equal(res.body.schedules[0].user_id, 10);
    assert.equal(sql.calls[0].queryText.includes("user_shops"), false);
    assert.match(sql.calls[0].queryText, /manager_id IS NULL OR u\.manager_id =/);
    assert.deepEqual(sql.calls[0].values, [5]);
    assert.ok(sql.calls[1].values.includes(3));
  });

  test("super_admin queries all active workers without manager_id or user_shops filter", async () => {
    const sql = createMockSql([[], []]);
    const { listSchedules } = makeScheduleHandlers({ sql });

    const res = await invokeHandler(listSchedules, {
      shopId: 7,
      user: { id: 1, role: "super_admin" },
      query: { month: "2026-11" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.month, "2026-11");
    assert.equal(res.body.days_in_month, 30);
    assert.deepEqual(res.body.workers, []);
    assert.deepEqual(res.body.schedules, []);
    assert.equal(sql.calls[0].queryText.includes("user_shops"), false);
    assert.equal(/manager_id IS NULL/.test(sql.calls[0].queryText), false);
    assert.deepEqual(sql.calls[0].values, []);
    assert.equal(sql.calls.length, 1);
  });
});

describe("schedulesController.bulkUpsertSchedules", () => {
  test("returns 404 when a referenced user_id does not exist (without requiring user_shops)", async () => {
    const sql = createMockSql([[]]);
    const { bulkUpsertSchedules } = makeScheduleHandlers({
      sql,
      auditQuery: () => Promise.resolve({ __audit: true }),
    });

    const res = await invokeHandler(bulkUpsertSchedules, {
      shopId: 2,
      user: { id: 5, role: "manager" },
      body: {
        month: "2026-12",
        entries: [{ user_id: 999, duty_date: "2026-12-10", shift_label: "Full Day" }],
      },
    });

    assert.equal(res.statusCode, 404);
    assert.equal(sql.calls[0].queryText.includes("user_shops"), false);
  });

  test("returns 403 when target worker belongs to another manager or is non-worker", async () => {
    const otherMgrSql = createMockSql([
      [{ id: 12, username: "ben", full_name: "Ben", role: "worker", is_active: true, manager_id: 88 }],
    ]);
    const { bulkUpsertSchedules: runOtherMgr } = makeScheduleHandlers({
      sql: otherMgrSql,
      auditQuery: () => Promise.resolve({ __audit: true }),
    });

    const resOtherMgr = await invokeHandler(runOtherMgr, {
      shopId: 2,
      user: { id: 5, role: "manager" },
      body: {
        month: "2026-12",
        entries: [{ user_id: 12, duty_date: "2026-12-10", shift_label: "Full Day" }],
      },
    });
    assert.equal(resOtherMgr.statusCode, 403);

    const nonWorkerSql = createMockSql([
      [{ id: 13, username: "mgr2", full_name: "Mgr 2", role: "manager", is_active: true, manager_id: null }],
    ]);
    const { bulkUpsertSchedules: runNonWorker } = makeScheduleHandlers({
      sql: nonWorkerSql,
      auditQuery: () => Promise.resolve({ __audit: true }),
    });

    const resNonWorker = await invokeHandler(runNonWorker, {
      shopId: 2,
      user: { id: 1, role: "super_admin" },
      body: {
        month: "2026-12",
        entries: [{ user_id: 13, duty_date: "2026-12-10", shift_label: "Full Day" }],
      },
    });
    assert.equal(resNonWorker.statusCode, 403);
  });

  test("returns 400 when target worker is inactive or entries violate month bounds", async () => {
    const badDateRes = await invokeHandler(
      makeScheduleHandlers({ sql: createMockSql() }).bulkUpsertSchedules,
      {
        shopId: 2,
        user: { id: 5, role: "manager" },
        body: {
          month: "2026-12",
          entries: [{ user_id: 10, duty_date: "2026-11-30", shift_label: "Full Day" }],
        },
      }
    );
    assert.equal(badDateRes.statusCode, 400);

    const inactiveSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana", role: "worker", is_active: false, manager_id: null }],
    ]);
    const inactiveRes = await invokeHandler(
      makeScheduleHandlers({ sql: inactiveSql }).bulkUpsertSchedules,
      {
        shopId: 2,
        user: { id: 5, role: "manager" },
        body: {
          month: "2026-12",
          entries: [{ user_id: 10, duty_date: "2026-12-10", shift_label: "Full Day" }],
        },
      }
    );
    assert.equal(inactiveRes.statusCode, 400);
  });

  test("executes upserts, deletes, and one transactional auditQuery inside sql.transaction", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    const sql = createMockSql([
      // 1. Target worker lookup
      [
        { id: 10, username: "ana", full_name: "Ana", role: "worker", is_active: true, manager_id: null },
        { id: 11, username: "ben", full_name: "Ben", role: "worker", is_active: true, manager_id: 5 },
      ],
      // 2. Upsert query result
      [
        {
          id: 50,
          shop_id: 4,
          user_id: 10,
          duty_date: "2026-12-15",
          shift_label: "Opening",
          start_time: "07:00:00",
          end_time: "15:00:00",
          notes: "Early open",
          created_by: 5,
        },
      ],
      // 3. Delete query result
      [{ id: 49, user_id: 11, duty_date: "2026-12-16" }],
    ]);

    const { bulkUpsertSchedules } = makeScheduleHandlers({
      sql,
      auditQuery: trackingAuditQuery,
    });

    const res = await invokeHandler(bulkUpsertSchedules, {
      shopId: 4,
      user: { id: 5, role: "manager" },
      body: {
        month: "2026-12",
        entries: [
          { user_id: 10, duty_date: "2026-12-15", shift_label: "Full Day" },
          {
            user_id: 10,
            duty_date: "2026-12-15",
            shift_label: "Opening",
            start_time: "07:00",
            end_time: "15:00",
            notes: "Early open",
          },
          { user_id: 11, duty_date: "2026-12-16", action: "delete" },
        ],
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.month, "2026-12");
    assert.equal(res.body.upserted_count, 1);
    assert.equal(res.body.deleted_count, 1);
    assert.equal(res.body.upserted[0].shift_label, "Opening");
    assert.equal(res.body.deleted[0].duty_date, "2026-12-16");

    assert.match(sql.calls[1].queryText, /ON CONFLICT \(shop_id, user_id, duty_date\) DO UPDATE/);
    assert.match(sql.calls[2].queryText, /DELETE FROM duty_schedules/);

    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].shopId, 4);
    assert.equal(auditEvents[0].event.action, ACTIONS.payroll.scheduleUpdated);
    assert.deepEqual(auditEvents[0].event.changes, {
      month: "2026-12",
      upserted_count: 1,
      deleted_count: 1,
    });
  });
});

describe("schedulesController.getMySchedules", () => {
  test("returns signed-in user's rows across shops with shop_name", async () => {
    const sql = createMockSql([
      [
        {
          id: 77,
          shop_id: 9,
          shop_name: "Branch B",
          user_id: 22,
          duty_date: "2026-12-20",
          shift_label: "Closing",
          start_time: "13:00:00",
          end_time: "21:00:00",
          notes: "Lock front gate",
          created_by: 3,
        },
      ],
    ]);

    const { getMySchedules } = makeScheduleHandlers({
      sql,
      now: () => new Date("2026-12-14T10:00:00Z"),
    });

    const res = await invokeHandler(getMySchedules, {
      shopId: 6,
      user: { id: 22, role: "worker" },
      query: {},
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.month, "2026-12");
    assert.equal(res.body.schedules.length, 1);
    assert.equal(res.body.schedules[0].user_id, 22);
    assert.equal(res.body.schedules[0].shop_id, 9);
    assert.equal(res.body.schedules[0].shop_name, "Branch B");
    assert.equal(res.body.schedules[0].shift_label, "Closing");
    assert.match(sql.calls[0].queryText, /WHERE ds\.user_id = \?/);
    assert.equal(/WHERE.*shop_id =/.test(sql.calls[0].queryText), false);
    assert.equal(sql.calls[0].values[0], 22);
  });

  test("rejects invalid month query with 400", async () => {
    const { getMySchedules } = makeScheduleHandlers({ sql: createMockSql() });
    const res = await invokeHandler(getMySchedules, {
      shopId: 6,
      user: { id: 22, role: "worker" },
      query: { month: "2026-99" },
    });
    assert.equal(res.statusCode, 400);
  });
});

describe("schedulesController multi-shop support", () => {
  test("listSchedules scope=all returns accessible shops and multi-shop schedules with shop_name", async () => {
    const sql = createMockSql([
      // 1. resolveAccessibleShops
      [
        { id: 1, name: "Main Branch" },
        { id: 2, name: "West Branch" },
      ],
      // 2. fetchWorkers
      [
        { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null },
      ],
      // 3. duty_schedules across shops
      [
        { id: 1, shop_id: 1, shop_name: "Main Branch", user_id: 10, duty_date: "2026-12-01", shift_label: "Opening", start_time: "07:00:00", end_time: "15:00:00", notes: null },
        { id: 2, shop_id: 2, shop_name: "West Branch", user_id: 10, duty_date: "2026-12-02", shift_label: "Closing", start_time: "13:00:00", end_time: "21:00:00", notes: null },
      ],
    ]);

    const { listSchedules } = makeScheduleHandlers({ sql });
    const res = await invokeHandler(listSchedules, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1, 2] },
      query: { month: "2026-12", scope: "all" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.scope, "all");
    assert.deepEqual(res.body.shops, [
      { id: 1, name: "Main Branch" },
      { id: 2, name: "West Branch" },
    ]);
    assert.equal(res.body.schedules.length, 2);
    assert.equal(res.body.schedules[1].shop_name, "West Branch");
  });

  test("listSchedules rejects invalid scope with 400 and unauthorized shop_id with 403", async () => {
    const { listSchedules: badScopeFn } = makeScheduleHandlers({ sql: createMockSql() });
    const badRes = await invokeHandler(badScopeFn, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1] },
      query: { month: "2026-12", scope: "bogus" },
    });
    assert.equal(badRes.statusCode, 400);

    const unauthSql = createMockSql([[{ id: 1, name: "Main Branch" }]]);
    const { listSchedules: unauthFn } = makeScheduleHandlers({ sql: unauthSql });
    const unauthRes = await invokeHandler(unauthFn, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1] },
      query: { month: "2026-12", shop_id: "9" },
    });
    assert.equal(unauthRes.statusCode, 403);
  });

  test("bulkUpsertSchedules supports authorized cross-shop move and denies unauthorized shop_id", async () => {
    const auditEvents = [];
    const sql = createMockSql([
      // 1. resolveAccessibleShops
      [
        { id: 1, name: "Main Branch" },
        { id: 2, name: "West Branch" },
      ],
      // 2. target workers
      [
        { id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null },
      ],
      // 3. upsert on shop 2
      [
        { id: 50, shop_id: 2, user_id: 10, duty_date: "2026-12-01", shift_label: "Opening", start_time: "07:00:00", end_time: "15:00:00", notes: null },
      ],
      // 4. delete on shop 1
      [
        { id: 1, shop_id: 1, user_id: 10, duty_date: "2026-12-01" },
      ],
      // 5-6. audit queries (one per shop)
      [],
      [],
    ]);

    const { bulkUpsertSchedules } = makeScheduleHandlers({
      sql,
      auditQuery: (_req, event) => {
        auditEvents.push(event);
        return Promise.resolve([]);
      },
    });

    const res = await invokeHandler(bulkUpsertSchedules, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1, 2] },
      body: {
        month: "2026-12",
        entries: [
          { shop_id: 1, user_id: 10, duty_date: "2026-12-01", action: "delete" },
          { shop_id: 2, user_id: 10, duty_date: "2026-12-01", action: "upsert", shift_label: "Opening", start_time: "07:00", end_time: "15:00" },
        ],
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.upserted_count, 1);
    assert.equal(res.body.deleted_count, 1);
    assert.equal(res.body.upserted[0].shop_id, 2);
    assert.equal(res.body.upserted[0].shop_name, "West Branch");
    assert.equal(res.body.deleted[0].shop_id, 1);
    assert.equal(auditEvents.length, 2);
    assert.deepEqual(
      auditEvents.map((e) => e.shop_id).sort(),
      [1, 2]
    );

    const unauthSql = createMockSql([[{ id: 1, name: "Main Branch" }]]);
    const { bulkUpsertSchedules: unauthBulk } = makeScheduleHandlers({
      sql: unauthSql,
      auditQuery: () => Promise.resolve([]),
    });
    const unauthRes = await invokeHandler(unauthBulk, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1] },
      body: {
        month: "2026-12",
        entries: [
          { shop_id: 9, user_id: 10, duty_date: "2026-12-01", action: "upsert", shift_label: "Full Day" },
        ],
      },
    });
    assert.equal(unauthRes.statusCode, 403);
  });
});
