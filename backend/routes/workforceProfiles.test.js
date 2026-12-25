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
const { makePayrollProfileHandlers } = await import(
  "../controllers/payrollProfilesController.js"
);
const { makeServiceHandlers } = await import(
  "../controllers/servicesController.js"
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

  return { sql, calls };
};

describe("payroll router mounting & role guards", () => {
  test("mounts /api/payroll in server.js behind requireAuth and resolveShop", () => {
    const layers = app._router.stack.filter((layer) =>
      layer.regexp?.test("/api/payroll/profiles")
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

  test("GET /profiles and PUT /profiles/:userId allow manager/super_admin and deny worker", () => {
    for (const [method, path] of [
      ["get", "/profiles"],
      ["put", "/profiles/:userId"],
    ]) {
      const layer = routeLayerFor(payrollRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} missing`);
      const roleGuard = layer.route.stack[0].handle;

      const workerRes = invokeMiddleware(roleGuard, { user: { role: "worker" } });
      assert.equal(workerRes.statusCode, 403);
      assert.equal(workerRes.nextCalled, false);

      const managerRes = invokeMiddleware(roleGuard, { user: { role: "manager" } });
      assert.equal(managerRes.nextCalled, true);

      const adminRes = invokeMiddleware(roleGuard, { user: { role: "super_admin" } });
      assert.equal(adminRes.nextCalled, true);
    }
  });
});

describe("payrollProfilesController", () => {
  test("listPayProfiles scopes manager queries to unassigned or own workers and defaults empty profiles", async () => {
    const { sql, calls } = createMockSql([
      [
        {
          user_id: 5,
          username: "ana",
          full_name: "Ana Santos",
          role: "worker",
          is_active: true,
          manager_id: null,
          password_hash: "should-not-leak",
          token_version: 2,
          profile_id: null,
          daily_rate: null,
          ot_hourly_rate: null,
          fold_rate: null,
          standard_shift_hours: null,
          half_day_threshold_hours: null,
          updated_by: null,
          updated_at: null,
        },
      ],
    ]);
    const { listPayProfiles } = makePayrollProfileHandlers({ sql });

    const { statusCode, body } = await invokeHandler(listPayProfiles, {
      shopId: 2,
      user: { id: 10, role: "manager" },
    });

    assert.equal(statusCode, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].queryText.includes("user_shops"), false);
    assert.match(calls[0].queryText, /u\.manager_id IS NULL OR u\.manager_id =/);
    assert.deepEqual(calls[0].values, [2, 2, 10]);
    assert.equal(body.length, 1);
    assert.equal(body[0].daily_rate, 0);
    assert.equal(body[0].standard_shift_hours, 8);
    assert.equal(body[0].half_day_threshold_hours, 4);
    assert.equal(body[0].has_profile, false);
    assert.equal("password_hash" in body[0], false);
    assert.equal("token_version" in body[0], false);
  });

  test("listPayProfiles allows super_admin to see all active workers regardless of user_shops", async () => {
    const { sql, calls } = createMockSql([[]]);
    const { listPayProfiles } = makePayrollProfileHandlers({ sql });

    const { statusCode } = await invokeHandler(listPayProfiles, {
      shopId: 3,
      user: { id: 1, role: "super_admin" },
    });

    assert.equal(statusCode, 200);
    assert.equal(calls[0].queryText.includes("user_shops"), false);
    assert.equal(calls[0].queryText.includes("u.manager_id ="), false);
    assert.deepEqual(calls[0].values, [3, 3]);
  });

  test("upsertPayProfile rejects invalid user id and invalid profile numbers", async () => {
    const { sql } = createMockSql([]);
    const { upsertPayProfile } = makePayrollProfileHandlers({ sql });

    const badId = await invokeHandler(upsertPayProfile, {
      shopId: 1,
      user: { id: 1, role: "manager" },
      params: { userId: "abc" },
      body: { daily_rate: 500 },
    });
    assert.equal(badId.statusCode, 400);

    const badRate = await invokeHandler(upsertPayProfile, {
      shopId: 1,
      user: { id: 1, role: "manager" },
      params: { userId: "5" },
      body: { daily_rate: -10 },
    });
    assert.equal(badRate.statusCode, 400);

    const badHalf = await invokeHandler(upsertPayProfile, {
      shopId: 1,
      user: { id: 1, role: "manager" },
      params: { userId: "5" },
      body: { standard_shift_hours: 8, half_day_threshold_hours: 9 },
    });
    assert.equal(badHalf.statusCode, 400);
  });

  test("upsertPayProfile enforces worker existence without user_shops join, worker role, and manager scoping", async () => {
    const missingMock = createMockSql([[]]);
    const notFound = makePayrollProfileHandlers({ sql: missingMock.sql });
    const r404 = await invokeHandler(notFound.upsertPayProfile, {
      shopId: 1,
      user: { id: 10, role: "manager" },
      params: { userId: "5" },
      body: { daily_rate: 500 },
    });
    assert.equal(r404.statusCode, 404);
    assert.equal(missingMock.calls[0].queryText.includes("user_shops"), false);

    const wrongRole = makePayrollProfileHandlers({
      sql: createMockSql([[{ id: 5, role: "manager", is_active: true, manager_id: null }]]).sql,
    });
    const r400 = await invokeHandler(wrongRole.upsertPayProfile, {
      shopId: 1,
      user: { id: 10, role: "manager" },
      params: { userId: "5" },
      body: { daily_rate: 500 },
    });
    assert.equal(r400.statusCode, 400);

    const otherManagerWorker = makePayrollProfileHandlers({
      sql: createMockSql([[{ id: 5, role: "worker", is_active: true, manager_id: 99 }]]).sql,
    });
    const r403 = await invokeHandler(otherManagerWorker.upsertPayProfile, {
      shopId: 1,
      user: { id: 10, role: "manager" },
      params: { userId: "5" },
      body: { daily_rate: 500 },
    });
    assert.equal(r403.statusCode, 403);
  });

  test("upsertPayProfile upserts profile and writes transactional auditQuery", async () => {
    const savedRow = {
      id: 12,
      shop_id: 2,
      user_id: 5,
      daily_rate: "550.00",
      ot_hourly_rate: "85.00",
      fold_rate: "12.00",
      standard_shift_hours: "8.00",
      half_day_threshold_hours: "4.00",
      updated_by: 10,
      updated_at: "2026-12-14T00:00:00.000Z",
    };

    const { sql, calls } = createMockSql([
      [{ id: 5, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: 10 }],
      [{
        id: 12,
        daily_rate: "500.00",
        ot_hourly_rate: "75.00",
        fold_rate: "10.00",
        standard_shift_hours: "8.00",
        half_day_threshold_hours: "4.00",
      }],
      [savedRow],
      [],
    ]);
    const auditQuery = makeAuditQuery(sql);
    const { upsertPayProfile } = makePayrollProfileHandlers({ sql, auditQuery });

    const { statusCode, body } = await invokeHandler(upsertPayProfile, {
      shopId: 2,
      user: { id: 10, username: "maria", role: "manager" },
      ip: "127.0.0.1",
      params: { userId: "5" },
      body: {
        daily_rate: 550,
        ot_hourly_rate: 85,
        fold_rate: 12,
        standard_shift_hours: 8,
        half_day_threshold_hours: 4,
      },
    });

    assert.equal(statusCode, 200);
    assert.equal(body.user_id, 5);
    assert.equal(body.daily_rate, 550);
    assert.equal(body.fold_rate, 12);
    assert.equal(body.has_profile, true);

    const auditCall = calls.find((c) => c.queryText.includes("INSERT INTO audit_log"));
    assert.ok(auditCall);
    assert.equal(auditCall.values[3], 2);
    assert.equal(auditCall.values[4], ACTIONS.payroll.profileUpdated);
    const changes = JSON.parse(auditCall.values[8]);
    assert.equal(changes.before.daily_rate, 500);
    assert.equal(changes.after.daily_rate, 550);
  });
});

describe("servicesController fold_count support", () => {
  test("createService defaults fold_count to 0 and accepts valid integers", async () => {
    const audits = [];
    const { sql, calls } = createMockSql([
      [{ id: 7, service_name: "Wash", price: "60.00", freebies: [], fold_count: 0 }],
    ]);
    const { createService } = makeServiceHandlers({
      sql,
      recordAudit: (_req, event) => audits.push(event),
    });

    const res1 = await invokeHandler(createService, {
      shopId: 1,
      body: { service_name: "Wash", price: 60 },
    });
    assert.equal(res1.statusCode, 201);
    assert.equal(calls[0].values[4], 0);
    assert.equal(audits[0].changes.fold_count, 0);

    const { sql: sql2, calls: calls2 } = createMockSql([
      [{ id: 8, service_name: "Full Service", price: "170.00", freebies: [], fold_count: 2 }],
    ]);
    const { createService: create2 } = makeServiceHandlers({
      sql: sql2,
      recordAudit: (_req, event) => audits.push(event),
    });
    const res2 = await invokeHandler(create2, {
      shopId: 1,
      body: { service_name: "Full Service", price: 170, fold_count: 2 },
    });
    assert.equal(res2.statusCode, 201);
    assert.equal(calls2[0].values[4], 2);
    assert.equal(audits[1].changes.fold_count, 2);
  });

  test("createService and updateService reject invalid fold_count with 400", async () => {
    const { sql } = createMockSql([]);
    const { createService, updateService } = makeServiceHandlers({
      sql,
      recordAudit: () => {},
    });

    for (const bad of [-1, 1.5, 1001, "abc", null]) {
      const c = await invokeHandler(createService, {
        shopId: 1,
        body: { service_name: "Wash", price: 60, fold_count: bad },
      });
      assert.equal(c.statusCode, 400);

      const u = await invokeHandler(updateService, {
        shopId: 1,
        params: { id: "7" },
        body: { fold_count: bad },
      });
      assert.equal(u.statusCode, 400);
    }
  });

  test("updateService updates fold_count and includes it in audit diff", async () => {
    const audits = [];
    const before = { id: 7, service_name: "Fold", price: "40.00", freebies: [], fold_count: 0 };
    const after = { id: 7, service_name: "Fold", price: "40.00", freebies: [], fold_count: 1 };
    const { sql } = createMockSql([[before], [after]]);
    const { updateService } = makeServiceHandlers({
      sql,
      recordAudit: (_req, event) => audits.push(event),
    });

    const res = await invokeHandler(updateService, {
      shopId: 1,
      params: { id: "7" },
      body: { fold_count: 1 },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(audits[0].changes, {
      before: { fold_count: 0 },
      after: { fold_count: 1 },
    });
  });
});
