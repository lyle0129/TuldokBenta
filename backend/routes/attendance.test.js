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

  test("getTimeClock returns kiosk_configured: false for unconfigured worker accounts and configured allowlist otherwise", async () => {
    // 1. Unconfigured worker caller -> empty list, no logs query
    const unconfSql = createMockSql([[]]);
    const unconfRes = await invokeHandler(
      makeAttendanceHandlers({
        sql: unconfSql,
        now: () => new Date("2026-12-14T03:00:00.000Z"),
      }).getTimeClock,
      {
        shopId: 5,
        user: { id: 3, role: "worker", username: "rhod" },
      }
    );
    assert.equal(unconfRes.statusCode, 200);
    assert.equal(unconfRes.body.kiosk_configured, false);
    assert.deepEqual(unconfRes.body.workers, []);
    assert.deepEqual(unconfRes.body.logs, []);
    assert.equal(unconfSql.calls.length, 1);
    assert.match(unconfSql.calls[0].queryText, /kiosk_clock_in_workers/);
    assert.deepEqual(unconfSql.calls[0].values, [3, 3]);

    // 2. Configured kiosk worker caller -> only allowed workers + today/open logs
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
    assert.equal(res.body.kiosk_configured, true);
    assert.equal(res.body.workers.length, 2);
    assert.equal(res.body.logs.length, 1);
    assert.equal(res.body.logs[0].full_name, "Ana Santos");
    assert.equal(sql.calls[0].queryText.includes("user_shops"), false);
    assert.match(sql.calls[0].queryText, /kiosk_clock_in_workers/);
    assert.match(sql.calls[0].queryText, /u\.id <> \?/);
    assert.deepEqual(sql.calls[0].values, [2, 2]);
    assert.deepEqual(sql.calls[1].values, [5, "2026-12-14"]);

    // 3. Manager/super_admin caller still sees all active workers without kiosk filter
    const mgrSql = createMockSql([
      [{ user_id: 10, username: "ana", full_name: "Ana Santos", is_active: true }],
      [],
    ]);
    const mgrRes = await invokeHandler(
      makeAttendanceHandlers({
        sql: mgrSql,
        now: () => new Date("2026-12-14T03:00:00.000Z"),
      }).getTimeClock,
      {
        shopId: 5,
        user: { id: 1, role: "manager", username: "mgr" },
      }
    );
    assert.equal(mgrRes.statusCode, 200);
    assert.equal(mgrRes.body.kiosk_configured, true);
    assert.equal(mgrSql.calls[0].queryText.includes("kiosk_clock_in_workers"), false);
    assert.deepEqual(mgrSql.calls[0].values, [1]);
  });

  test("clockIn and clockOut enforce kiosk_clock_in_workers for worker callers while allowing managers", async () => {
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

    // Rejects unconfigured worker trying to clock in another worker (403)
    const deniedInSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true }],
      [], // not in kiosk_clock_in_workers
    ]);
    const deniedInRes = await invokeHandler(
      makeAttendanceHandlers({ sql: deniedInSql }).clockIn,
      {
        shopId: 5,
        user: { id: 2, username: "shop1_pos", role: "worker" },
        body: { user_id: 10 },
      }
    );
    assert.equal(deniedInRes.statusCode, 403);
    assert.match(deniedInRes.body.message, /not configured to clock in/i);

    // Rejects unconfigured worker trying to clock out another worker (403)
    const deniedOutSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true }],
      [], // no kiosk_clock_in_workers rows for caller
    ]);
    const deniedOutRes = await invokeHandler(
      makeAttendanceHandlers({ sql: deniedOutSql }).clockOut,
      {
        shopId: 5,
        user: { id: 3, username: "rhod", role: "worker" },
        body: { user_id: 10, break_minutes: 60 },
      }
    );
    assert.equal(deniedOutRes.statusCode, 403);
    assert.match(deniedOutRes.body.message, /not configured as a Time Clock/i);

    // Succeeds for configured kiosk worker clocking in an allowed worker
    const kioskInSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true }],
      [{ "?column?": 1 }], // allowed in kiosk_clock_in_workers
      [], // no duplicate active shift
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
    assert.match(kioskInSql.calls[1].queryText, /kiosk_clock_in_workers/);
    assert.equal(auditEvents[0].event.changes.user_id, 10);
    assert.equal(auditEvents[0].event.changes.via_kiosk, true);

    // Kiosk clock-out succeeds for configured kiosk account (even if worker removed mid-shift)
    const kioskOutSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true }],
      [{ "?column?": 1 }], // caller has at least one kiosk worker configured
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

    // Manager override can clock in any active worker without kiosk_clock_in_workers check
    const mgrInSql = createMockSql([
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true }],
      [],
      [
        {
          id: 93,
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
    ]);
    const mgrInRes = await invokeHandler(
      makeAttendanceHandlers({
        sql: mgrInSql,
        auditQuery: trackingAuditQuery,
        now: () => new Date("2026-12-14T01:00:00.000Z"),
      }).clockIn,
      {
        shopId: 5,
        user: { id: 1, username: "mgr", role: "manager" },
        body: { user_id: 10 },
      }
    );
    assert.equal(mgrInRes.statusCode, 201);
    assert.equal(
      mgrInSql.calls.some((c) => c.queryText.includes("kiosk_clock_in_workers")),
      false
    );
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
      // 2b. Commission types (empty -> legacy fold fallback)
      [],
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
    // Filtered to user_id=10, only Ana's row is returned, BUT shop-wide on_duty_count = 2 (Ana + Ben; Carl has day_fraction=0).
    // Ben has fold_share_override = 10, so remainder pooling gives Ana 25 - 10 = 15.
    assert.equal(res.body.logs.length, 1);
    assert.equal(res.body.logs[0].user_id, 10);
    assert.equal(res.body.logs[0].shop_day_folds, 25);
    assert.equal(res.body.logs[0].on_duty_count, 2);
    assert.equal(res.body.logs[0].auto_fold_share, 15);
    assert.equal(res.body.logs[0].effective_fold_share, 15);

    // Ensure no user_shops or shops.timezone queries exist
    for (const call of sql.calls) {
      assert.equal(call.queryText.includes("user_shops"), false);
      assert.equal(call.queryText.includes("timezone"), false);
    }
    assert.match(sql.calls[3].queryText, /deleted_at IS NULL/);
    assert.match(sql.calls[4].queryText, /AT TIME ZONE 'UTC' AT TIME ZONE/);
    assert.match(sql.calls[5].queryText, /AT TIME ZONE 'UTC' AT TIME ZONE/);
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

describe("attendanceController cross-shop calendar & mutations", () => {
  test("listAttendance with invalid scope returns 400", async () => {
    const { listAttendance } = makeAttendanceHandlers({
      sql: createMockSql([]),
    });
    const res = await invokeHandler(listAttendance, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1, 2] },
      query: { from: "2026-12-01", to: "2026-12-31", scope: "invalid" },
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /scope must be/i);
  });

  test("listAttendance scope=all isolates per-shop fold splits and includes shop_name", async () => {
    const sql = createMockSql([
      // 1. Accessible shops
      [
        { id: 1, name: "Main Branch" },
        { id: 2, name: "West Branch" },
      ],
      // 2. Active workers in manager scope
      [
        { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null },
        { user_id: 11, username: "ben", full_name: "Ben Cruz", role: "worker", is_active: true, manager_id: null },
        { user_id: 12, username: "cara", full_name: "Cara Lim", role: "worker", is_active: true, manager_id: null },
      ],
      // 3. Attendance logs across both shops on the same date
      [
        {
          id: 201,
          shop_id: 1,
          shop_name: "Main Branch",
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
          id: 202,
          shop_id: 1,
          shop_name: "Main Branch",
          user_id: 11,
          username: "ben",
          full_name: "Ben Cruz",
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
          id: 203,
          shop_id: 2,
          shop_name: "West Branch",
          user_id: 12,
          username: "cara",
          full_name: "Cara Lim",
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
      // 3b. Commission types (empty -> legacy fold fallback)
      [],
      // 4. Services with fold_count across both shops
      [
        { shop_id: 1, service_name: "Wash & Fold", fold_count: 10 },
        { shop_id: 2, service_name: "Wash & Fold", fold_count: 5 },
      ],
      // 5. Open sales
      [
        { shop_id: 1, work_date: "2026-12-14", items: [{ type: "service", service_name: "Wash & Fold", qty: 2 }] },
      ],
      // 6. Closed sales
      [
        { shop_id: 2, work_date: "2026-12-14", items: [{ type: "service", service_name: "Wash & Fold", qty: 3 }] },
      ],
    ]);

    const { listAttendance } = makeAttendanceHandlers({ sql });
    const res = await invokeHandler(listAttendance, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1, 2] },
      query: { from: "2026-12-01", to: "2026-12-31", scope: "all" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.scope, "all");
    assert.equal(res.body.has_fold_services, true);
    assert.deepEqual(res.body.shops, [
      { id: 1, name: "Main Branch" },
      { id: 2, name: "West Branch" },
    ]);

    // Shop 1: 20 folds / 2 on duty = 10 each; Shop 2: 15 folds / 1 on duty = 15
    assert.deepEqual(res.body.daily_folds_by_shop["1:2026-12-14"], {
      shop_id: 1,
      work_date: "2026-12-14",
      shop_day_folds: 20,
      on_duty_count: 2,
      auto_fold_share: 10,
    });
    assert.deepEqual(res.body.daily_folds_by_shop["2:2026-12-14"], {
      shop_id: 2,
      work_date: "2026-12-14",
      shop_day_folds: 15,
      on_duty_count: 1,
      auto_fold_share: 15,
    });
    assert.deepEqual(res.body.daily_folds["2026-12-14"], {
      work_date: "2026-12-14",
      shop_day_folds: 35,
      on_duty_count: 3,
      auto_fold_share: null,
    });

    const mainLog = res.body.logs.find((l) => l.id === 201);
    const westLog = res.body.logs.find((l) => l.id === 203);
    assert.equal(mainLog.shop_name, "Main Branch");
    assert.equal(mainLog.auto_fold_share, 10);
    assert.equal(westLog.shop_name, "West Branch");
    assert.equal(westLog.auto_fold_share, 15);
  });

  test("listAttendance with unauthorized shop_id returns 403 for manager", async () => {
    const sql = createMockSql([
      [{ id: 1, name: "Main Branch" }],
    ]);
    const { listAttendance } = makeAttendanceHandlers({ sql });
    const res = await invokeHandler(listAttendance, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1] },
      query: { from: "2026-12-01", to: "2026-12-31", shop_id: "9" },
    });
    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /do not have access/i);
  });

  test("createAttendance allows explicit authorized shop_id and writes audit for target shop", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push(event);
      return Promise.resolve({ __audit: true });
    };

    const sql = createMockSql([
      // 1. Verify target shop active
      [{ id: 2, name: "West Branch" }],
      // 2. Worker lookup
      [{ id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true, manager_id: null }],
      // 3. Duplicate check
      [],
      // 4. Insert returning
      [
        {
          id: 301,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-15",
          time_in: null,
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "manager",
          notes: "Covered West",
          edited_by: 5,
        },
      ],
    ]);

    const { createAttendance } = makeAttendanceHandlers({
      sql,
      auditQuery: trackingAuditQuery,
    });

    const res = await invokeHandler(createAttendance, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1, 2] },
      body: {
        shop_id: 2,
        user_id: 10,
        work_date: "2026-12-15",
        day_fraction: 1,
        ot_hours: 0,
        notes: "Covered West",
      },
    });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.attendance.shop_id, 2);
    assert.equal(res.body.attendance.shop_name, "West Branch");
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].shop_id, 2);
  });

  test("createAttendance rejects unauthorized shop_id for manager with 403", async () => {
    const { createAttendance } = makeAttendanceHandlers({
      sql: createMockSql([]),
    });
    const res = await invokeHandler(createAttendance, {
      shopId: 1,
      user: { id: 5, role: "manager", shops: [1] },
      body: {
        shop_id: 9,
        user_id: 10,
        work_date: "2026-12-15",
        day_fraction: 1,
      },
    });
    assert.equal(res.statusCode, 403);
  });

  test("updateAttendance and deleteAttendance support explicit authorized shop_id", async () => {
    const auditEvents = [];
    const trackingAuditQuery = (_req, event) => {
      auditEvents.push(event);
      return Promise.resolve({ __audit: true });
    };

    const updateSql = createMockSql([
      // 1. Target shop active
      [{ id: 2, name: "West Branch" }],
      // 2. Existing log in target shop
      [
        {
          id: 301,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-15",
          time_in: null,
          time_out: null,
          break_minutes: 0,
          day_fraction: "1.00",
          ot_hours: "0.00",
          fold_share_override: null,
          source: "manager",
          notes: null,
          edited_by: 5,
          username: "ana",
          full_name: "Ana Santos",
          role: "worker",
          is_active: true,
          manager_id: null,
        },
      ],
      // 3. Updated row
      [
        {
          id: 301,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-15",
          time_in: null,
          time_out: null,
          break_minutes: 0,
          day_fraction: "0.50",
          ot_hours: "1.00",
          fold_share_override: null,
          source: "manager",
          notes: "Half day",
          edited_by: 5,
        },
      ],
    ]);

    const { updateAttendance, deleteAttendance } = makeAttendanceHandlers({
      sql: updateSql,
      auditQuery: trackingAuditQuery,
    });

    const updateRes = await invokeHandler(updateAttendance, {
      shopId: 1,
      params: { id: "301" },
      user: { id: 5, role: "manager", shops: [1, 2] },
      body: { shop_id: 2, day_fraction: 0.5, ot_hours: 1, notes: "Half day" },
    });
    assert.equal(updateRes.statusCode, 200);
    assert.equal(updateRes.body.attendance.shop_id, 2);
    assert.equal(updateRes.body.attendance.shop_name, "West Branch");
    assert.equal(auditEvents[0].shop_id, 2);

    const deleteSql = createMockSql([
      // 1. Target shop active
      [{ id: 2, name: "West Branch" }],
      // 2. Existing log
      [
        {
          id: 301,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-15",
          username: "ana",
          full_name: "Ana Santos",
          role: "worker",
          manager_id: null,
        },
      ],
      // 3. Deleted row
      [
        {
          id: 301,
          shop_id: 2,
          user_id: 10,
          work_date: "2026-12-15",
          time_in: null,
          time_out: null,
          break_minutes: 0,
          day_fraction: "0.50",
          ot_hours: "1.00",
          fold_share_override: null,
          source: "manager",
          notes: "Half day",
          edited_by: 5,
        },
      ],
    ]);

    const { deleteAttendance: deleteHandler } = makeAttendanceHandlers({
      sql: deleteSql,
      auditQuery: trackingAuditQuery,
    });

    const deleteRes = await invokeHandler(deleteHandler, {
      shopId: 1,
      params: { id: "301" },
      query: { shop_id: "2" },
      user: { id: 5, role: "manager", shops: [1, 2] },
      body: { reason: "Moved shift" },
    });
    assert.equal(deleteRes.statusCode, 200);
    assert.equal(deleteRes.body.deleted, true);
    assert.equal(auditEvents[1].shop_id, 2);

    // Unauthorized shop_id rejected on update/delete
    const badUpdateRes = await invokeHandler(updateAttendance, {
      shopId: 1,
      params: { id: "301" },
      user: { id: 5, role: "manager", shops: [1] },
      body: { shop_id: 9, day_fraction: 0.5 },
    });
    assert.equal(badUpdateRes.statusCode, 403);

    const badDeleteRes = await invokeHandler(deleteAttendance, {
      shopId: 1,
      params: { id: "301" },
      query: { shop_id: "9" },
      user: { id: 5, role: "manager", shops: [1] },
      body: {},
    });
    assert.equal(badDeleteRes.statusCode, 403);
  });

  test("updateAttendance rejects shop_id-only body as empty update", async () => {
    const { updateAttendance } = makeAttendanceHandlers({
      sql: createMockSql([]),
    });
    const res = await invokeHandler(updateAttendance, {
      shopId: 1,
      params: { id: "301" },
      user: { id: 5, role: "manager", shops: [1, 2] },
      body: { shop_id: 2 },
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /No valid attendance fields/i);
  });
});
