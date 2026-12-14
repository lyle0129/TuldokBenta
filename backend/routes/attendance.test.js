import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { default: attendanceRouter } = await import("./attendance.js");
const { makeAttendanceHandlers } = await import(
  "../controllers/attendanceController.js"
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

describe("attendance route guards", () => {
  test("manager+ endpoints allow manager and super_admin, deny worker", () => {
    for (const [method, path] of [
      ["get", "/"],
      ["post", "/"],
      ["put", "/:id"],
      ["delete", "/:id"],
    ]) {
      const layer = routeLayerFor(attendanceRouter, method, path);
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

  test("self-service and shop kiosk endpoints allow worker, manager, and super_admin, deny unknown", () => {
    for (const [method, path] of [
      ["get", "/mine"],
      ["get", "/kiosk"],
      ["post", "/clock-in"],
      ["post", "/clock-out"],
    ]) {
      const layer = routeLayerFor(attendanceRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} must exist`);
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
    }
  });
});

describe("attendanceController self-service", () => {
  test("getMyAttendance returns logs across all shops plus active-shop open_shift", async () => {
    const sql = createMockSql([
      [
        {
          id: 50,
          shop_id: 9,
          shop_name: "Branch B",
          user_id: 22,
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: "2026-12-14 09:00:00",
          break_minutes: 60,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: null,
          edited_by: null,
        },
      ],
      [
        {
          id: 51,
          shop_id: 3,
          shop_name: "Main",
          user_id: 22,
          work_date: "2026-12-14",
          time_in: "2026-12-14 10:00:00",
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: "Evening shift",
          edited_by: null,
        },
      ],
    ]);

    const { getMyAttendance } = makeAttendanceHandlers({
      sql,
      now: () => new Date("2026-12-14T10:00:00Z"),
    });

    const res = await invokeHandler(getMyAttendance, {
      shopId: 3,
      user: { id: 22, role: "worker" },
      query: {},
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.from, "2026-12-01");
    assert.equal(res.body.to, "2026-12-14");
    assert.equal(res.body.logs.length, 1);
    assert.equal(res.body.logs[0].shop_name, "Branch B");
    assert.equal(res.body.open_shift.id, 51);
    assert.equal(res.body.open_shift.shop_id, 3);
    // First query (logs) must not filter by shop_id, second query (open_shift) must filter by shop_id
    assert.equal(/WHERE[\s\S]*shop_id\s*=/.test(sql.calls[0].queryText), false);
    assert.match(sql.calls[1].queryText, /shop_id\s*=\s*\?/);
    assert.match(sql.calls[0].queryText, /deleted_at IS NULL/);
    assert.match(sql.calls[1].queryText, /deleted_at IS NULL/);
  });

  test("clockIn anchors work_date in Asia/Manila, rejects duplicate with 409, and audits transactionally", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    const sql = createMockSql([
      [], // no duplicate active row
      [
        {
          id: 88,
          shop_id: 4,
          user_id: 22,
          work_date: "2026-12-15",
          time_in: "2026-12-14 20:00:00",
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: "Early",
          edited_by: null,
        },
      ],
    ]);

    const { clockIn } = makeAttendanceHandlers({
      sql,
      auditQuery: trackingAuditQuery,
      // 20:00 UTC on Dec 14 = 04:00 AM Dec 15 in Asia/Manila
      now: () => new Date("2026-12-14T20:00:00.000Z"),
    });

    const res = await invokeHandler(clockIn, {
      shopId: 4,
      user: { id: 22, username: "ana", role: "worker" },
      body: { notes: "Early" },
    });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.attendance.work_date, "2026-12-15");
    assert.equal(res.body.attendance.source, "worker");
    assert.equal(sql.calls[0].values[2], "2026-12-15");
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].event.action, ACTIONS.payroll.attendanceLogged);

    // Duplicate active row returns 409
    const dupSql = createMockSql([[{ id: 88 }]]);
    const { clockIn: clockInDup } = makeAttendanceHandlers({ sql: dupSql });
    const dupRes = await invokeHandler(clockInDup, {
      shopId: 4,
      user: { id: 22, username: "ana", role: "worker" },
      body: {},
    });
    assert.equal(dupRes.statusCode, 409);

    // PG 23505 unique constraint error returns 409
    const pgUniqueErr = Object.assign(new Error("duplicate"), { code: "23505" });
    const raceSql = createMockSql([[], []], pgUniqueErr);
    const { clockIn: clockInRace } = makeAttendanceHandlers({
      sql: raceSql,
      auditQuery: trackingAuditQuery,
    });
    const raceRes = await invokeHandler(clockInRace, {
      shopId: 4,
      user: { id: 22, username: "ana", role: "worker" },
      body: {},
    });
    assert.equal(raceRes.statusCode, 409);
  });

  test("clockOut computes day_fraction & ot_hours from worker_pay_profiles and audits transactionally", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    const sql = createMockSql([
      // 1. Open shift
      [
        {
          id: 88,
          shop_id: 4,
          user_id: 22,
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: null,
          edited_by: null,
        },
      ],
      // 2. Pay profile (8h standard, 4h half-day)
      [{ standard_shift_hours: "8.00", half_day_threshold_hours: "4.00" }],
      // 3. Updated row
      [
        {
          id: 88,
          shop_id: 4,
          user_id: 22,
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: "2026-12-14 10:30:00",
          break_minutes: 30,
          day_fraction: "1.00",
          ot_hours: "2.00",
          fold_share_override: null,
          source: "worker",
          notes: "Done",
          edited_by: null,
        },
      ],
    ]);

    const { clockOut } = makeAttendanceHandlers({
      sql,
      auditQuery: trackingAuditQuery,
      now: () => new Date("2026-12-14T10:30:00.000Z"),
    });

    const res = await invokeHandler(clockOut, {
      shopId: 4,
      user: { id: 22, username: "ana", role: "worker" },
      body: { break_minutes: 30, notes: "Done" },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.suggestion, {
      net_hours: 10,
      day_fraction: 1,
      ot_hours: 2,
    });
    assert.equal(res.body.attendance.ot_hours, 2);
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].event.action, ACTIONS.payroll.attendanceUpdated);

    // Missing open shift -> 404
    const noShiftRes = await invokeHandler(
      makeAttendanceHandlers({ sql: createMockSql([[]]) }).clockOut,
      { shopId: 4, user: { id: 22, role: "worker" }, body: {} }
    );
    assert.equal(noShiftRes.statusCode, 404);
  });

  test("getTimeClock lists active workers excluding signed-in user without user_shops join and returns today/open logs", async () => {
    const sql = createMockSql([
      [
        { user_id: 10, username: "ana", full_name: "Ana Santos", is_active: true },
        { user_id: 11, username: "ben", full_name: "Ben Cruz", is_active: true },
      ],
      [
        {
          id: 91,
          shop_id: 5,
          user_id: 10,
          username: "ana",
          full_name: "Ana Santos",
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: "Morning",
          edited_by: null,
        },
      ],
    ]);

    const { getTimeClock } = makeAttendanceHandlers({
      sql,
      now: () => new Date("2026-12-14T03:00:00.000Z"),
    });

    const res = await invokeHandler(getTimeClock, {
      shopId: 5,
      user: { id: 2, role: "worker", username: "shop1_pos" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.today, "2026-12-14");
    assert.equal(res.body.workers.length, 2);
    assert.equal(res.body.logs.length, 1);
    assert.equal(res.body.logs[0].full_name, "Ana Santos");
    assert.equal(sql.calls[0].queryText.includes("user_shops"), false);
    assert.match(sql.calls[0].queryText, /u\.id <> \?/);
    assert.deepEqual(sql.calls[0].values, [2]);
    assert.deepEqual(sql.calls[1].values, [5, "2026-12-14"]);
  });

  test("clockIn and clockOut accept explicit worker user_id for shop kiosk without user_shops join", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    // Rejects non-worker target on kiosk clock-in
    const mgrSql = createMockSql([
      [{ id: 9, username: "mgr", full_name: "Boss", role: "manager", is_active: true }],
    ]);
    const mgrRes = await invokeHandler(
      makeAttendanceHandlers({ sql: mgrSql }).clockIn,
      {
        shopId: 5,
        user: { id: 2, username: "shop1_pos", role: "worker" },
        body: { user_id: 9 },
      }
    );
    assert.equal(mgrRes.statusCode, 400);

    // Rejects missing target on kiosk clock-in
    const missingRes = await invokeHandler(
      makeAttendanceHandlers({ sql: createMockSql([[]]) }).clockIn,
      {
        shopId: 5,
        user: { id: 2, username: "shop1_pos", role: "worker" },
        body: { user_id: 999 },
      }
    );
    assert.equal(missingRes.statusCode, 404);

    // Succeeds for valid active worker via shop kiosk
    const kioskInSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true }],
      [],
      [
        {
          id: 92,
          shop_id: 5,
          user_id: 10,
          work_date: "2026-12-14",
          time_in: "2026-12-14 01:00:00",
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: "Shop kiosk",
          edited_by: null,
        },
      ],
    ]);
    const inRes = await invokeHandler(
      makeAttendanceHandlers({
        sql: kioskInSql,
        auditQuery: trackingAuditQuery,
        now: () => new Date("2026-12-14T01:00:00.000Z"),
      }).clockIn,
      {
        shopId: 5,
        user: { id: 2, username: "shop1_pos", role: "worker" },
        body: { user_id: 10, notes: "Shop kiosk" },
      }
    );
    assert.equal(inRes.statusCode, 201);
    assert.equal(inRes.body.attendance.user_id, 10);
    assert.equal(inRes.body.attendance.username, "ana");
    assert.equal(inRes.body.attendance.full_name, "Ana Santos");
    assert.equal(kioskInSql.calls[0].queryText.includes("user_shops"), false);
    assert.equal(auditEvents[0].event.changes.user_id, 10);
    assert.equal(auditEvents[0].event.changes.via_kiosk, true);

    // Kiosk clock-out for worker 10
    const kioskOutSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true }],
      [
        {
          id: 92,
          shop_id: 5,
          user_id: 10,
          work_date: "2026-12-14",
          time_in: "2026-12-14 01:00:00",
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: null,
          edited_by: null,
        },
      ],
      [{ standard_shift_hours: "8.00", half_day_threshold_hours: "4.00" }],
      [
        {
          id: 92,
          shop_id: 5,
          user_id: 10,
          work_date: "2026-12-14",
          time_in: "2026-12-14 01:00:00",
          time_out: "2026-12-14 10:00:00",
          break_minutes: 60,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: null,
          edited_by: null,
        },
      ],
    ]);
    const outRes = await invokeHandler(
      makeAttendanceHandlers({
        sql: kioskOutSql,
        auditQuery: trackingAuditQuery,
        now: () => new Date("2026-12-14T10:00:00.000Z"),
      }).clockOut,
      {
        shopId: 5,
        user: { id: 2, username: "shop1_pos", role: "worker" },
        body: { user_id: 10, break_minutes: 60 },
      }
    );
    assert.equal(outRes.statusCode, 200);
    assert.equal(outRes.body.attendance.user_id, 10);
    assert.deepEqual(outRes.body.suggestion, {
      net_hours: 8,
      day_fraction: 1,
      ot_hours: 0,
    });
    assert.equal(auditEvents[1].event.changes.user_id, 10);
    assert.equal(auditEvents[1].event.changes.via_kiosk, true);
  });
});

describe("attendanceController manager operations", () => {
  test("listAttendance uses shop-wide on_duty_count even when filtered by user_id, never joins user_shops or queries shops.timezone", async () => {
    const sql = createMockSql([
      // 1. Workers in scope
      [
        { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null },
        { user_id: 11, username: "ben", full_name: "Ben Cruz", role: "worker", is_active: true, manager_id: 5 },
      ],
      // 2. ALL shop attendance logs on 2026-12-14 (2 workers on duty, 1 absent with 0 fraction)
      [
        {
          id: 1,
          shop_id: 3,
          user_id: 10,
          username: "ana",
          full_name: "Ana Santos",
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: "2026-12-14 09:00:00",
          break_minutes: 60,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: null,
          edited_by: null,
        },
        {
          id: 2,
          shop_id: 3,
          user_id: 11,
          username: "ben",
          full_name: "Ben Cruz",
          work_date: "2026-12-14",
          time_in: "2026-12-14 01:00:00",
          time_out: "2026-12-14 05:00:00",
          break_minutes: 0,
          day_fraction: "0.50",
          ot_hours: "0.00",
          fold_share_override: 10,
          source: "manager",
          notes: null,
          edited_by: 5,
        },
        {
          id: 3,
          shop_id: 3,
          user_id: 99,
          username: "carl",
          full_name: "Carl Lim",
          work_date: "2026-12-14",
          time_in: null,
          time_out: null,
          break_minutes: 0,
          day_fraction: "0.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "manager",
          notes: "Off",
          edited_by: 5,
        },
      ],
      // 3. Services
      [
        { service_name: "Full Service", fold_count: 1 },
        { service_name: "Wash", fold_count: 0 },
      ],
      // 4. Open sales
      [
        {
          work_date: "2026-12-14",
          items: [{ type: "service", service_name: "Full Service", qty: 10 }],
        },
      ],
      // 5. Closed sales
      [
        {
          work_date: "2026-12-14",
          items: [{ type: "service", service_name: "Full Service", qty: 15, fold_count: 1 }],
        },
      ],
    ]);

    const { listAttendance } = makeAttendanceHandlers({ sql });
    const res = await invokeHandler(listAttendance, {
      shopId: 3,
      user: { id: 5, role: "manager" },
      query: { from: "2026-12-14", to: "2026-12-14", user_id: "10" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.has_fold_services, true);
    // Filtered to user_id=10, only Ana's row is returned, BUT shop-wide on_duty_count = 2 (Ana + Ben; Carl has day_fraction=0)
    assert.equal(res.body.logs.length, 1);
    assert.equal(res.body.logs[0].user_id, 10);
    assert.equal(res.body.logs[0].shop_day_folds, 25);
    assert.equal(res.body.logs[0].on_duty_count, 2);
    assert.equal(res.body.logs[0].auto_fold_share, 12.5);
    assert.equal(res.body.logs[0].effective_fold_share, 12.5);

    // Ensure no user_shops or shops.timezone queries exist
    for (const call of sql.calls) {
      assert.equal(call.queryText.includes("user_shops"), false);
      assert.equal(call.queryText.includes("timezone"), false);
    }
    assert.match(sql.calls[2].queryText, /deleted_at IS NULL/);
    assert.match(sql.calls[3].queryText, /AT TIME ZONE 'UTC' AT TIME ZONE/);
    assert.match(sql.calls[4].queryText, /AT TIME ZONE 'UTC' AT TIME ZONE/);
  });

  test("createAttendance enforces cross-shop worker rules and explicit manager precedence", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    // 1. Explicit manager day_fraction & ot_hours win even when time_in & time_out are provided
    const explicitSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana", role: "worker", is_active: true, manager_id: null }],
      [], // no duplicate
      [
        {
          id: 70,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: "2026-12-14 10:00:00",
          break_minutes: 0,
          day_fraction: "0.50",
          ot_hours: "0.00",
          fold_share_override: "5.00",
          source: "manager",
          notes: "Manual override",
          edited_by: 5,
        },
      ],
    ]);

    const { createAttendance } = makeAttendanceHandlers({
      sql: explicitSql,
      auditQuery: trackingAuditQuery,
    });

    const explicitRes = await invokeHandler(createAttendance, {
      shopId: 2,
      user: { id: 5, role: "manager" },
      body: {
        user_id: 10,
        work_date: "2026-12-14",
        time_in: "2026-12-14T00:00:00Z",
        time_out: "2026-12-14T10:00:00Z",
        day_fraction: 0.5,
        ot_hours: 0,
        fold_share_override: 5,
        notes: "Manual override",
      },
    });

    assert.equal(explicitRes.statusCode, 201);
    assert.equal(explicitRes.body.attendance.day_fraction, 0.5);
    assert.equal(explicitRes.body.attendance.ot_hours, 0);
    assert.equal(explicitRes.body.attendance.fold_share_override, 5);
    assert.equal(explicitSql.calls[0].queryText.includes("user_shops"), false);
    assert.equal(auditEvents.length, 1);

    // 2. Other manager's worker -> 403
    const otherMgrRes = await invokeHandler(
      makeAttendanceHandlers({
        sql: createMockSql([
          [{ id: 12, username: "ben", full_name: "Ben", role: "worker", is_active: true, manager_id: 99 }],
        ]),
      }).createAttendance,
      {
        shopId: 2,
        user: { id: 5, role: "manager" },
        body: { user_id: 12, work_date: "2026-12-14" },
      }
    );
    assert.equal(otherMgrRes.statusCode, 403);

    // 3. Inactive worker -> 400
    const inactiveRes = await invokeHandler(
      makeAttendanceHandlers({
        sql: createMockSql([
          [{ id: 12, username: "ben", full_name: "Ben", role: "worker", is_active: false, manager_id: null }],
        ]),
      }).createAttendance,
      {
        shopId: 2,
        user: { id: 5, role: "manager" },
        body: { user_id: 12, work_date: "2026-12-14" },
      }
    );
    assert.equal(inactiveRes.statusCode, 400);
  });

  test("updateAttendance auto-fills omitted metrics when timestamps change and rejects deleted_at", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    const badPut = await invokeHandler(
      makeAttendanceHandlers({ sql: createMockSql() }).updateAttendance,
      {
        shopId: 2,
        params: { id: "70" },
        user: { id: 5, role: "manager" },
        body: { deleted_at: "2026-12-14T00:00:00Z" },
      }
    );
    assert.equal(badPut.statusCode, 400);

    const sql = createMockSql([
      // 1. Existing row
      [
        {
          id: 70,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "worker",
          notes: null,
          edited_by: null,
          username: "ana",
          full_name: "Ana",
          role: "worker",
          is_active: true,
          manager_id: null,
        },
      ],
      // 2. Pay profile lookup
      [{ standard_shift_hours: "8.00", half_day_threshold_hours: "4.00" }],
      // 3. Updated row
      [
        {
          id: 70,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-14",
          time_in: "2026-12-14 00:00:00",
          time_out: "2026-12-14 09:30:00",
          break_minutes: 30,
          day_fraction: "1.00",
          ot_hours: "1.00",
          fold_share_override: null,
          source: "worker",
          notes: "Corrected clock out",
          edited_by: 5,
        },
      ],
    ]);

    const { updateAttendance } = makeAttendanceHandlers({
      sql,
      auditQuery: trackingAuditQuery,
    });
    const res = await invokeHandler(updateAttendance, {
      shopId: 2,
      params: { id: "70" },
      user: { id: 5, role: "manager" },
      body: {
        time_out: "2026-12-14T09:30:00Z",
        break_minutes: 30,
        notes: "Corrected clock out",
      },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.attendance.ot_hours, 1);
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].event.action, ACTIONS.payroll.attendanceUpdated);
  });

  test("deleteAttendance performs soft-delete with reason and transactional audit", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    const sql = createMockSql([
      [
        {
          id: 70,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-14",
          username: "ana",
          full_name: "Ana",
          role: "worker",
          manager_id: null,
        },
      ],
      [
        {
          id: 70,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-14",
          time_in: null,
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "manager",
          notes: null,
          edited_by: 5,
        },
      ],
    ]);

    const { deleteAttendance } = makeAttendanceHandlers({
      sql,
      auditQuery: trackingAuditQuery,
    });

    const res = await invokeHandler(deleteAttendance, {
      shopId: 2,
      params: { id: "70" },
      user: { id: 5, role: "manager" },
      body: { reason: "Duplicate entry" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.deleted, true);
    assert.match(sql.calls[1].queryText, /SET[\s\S]*deleted_at = NOW\(\)/);
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].event.action, ACTIONS.payroll.attendanceDeleted);
    assert.equal(auditEvents[0].event.changes.reason, "Duplicate entry");
  });
});
