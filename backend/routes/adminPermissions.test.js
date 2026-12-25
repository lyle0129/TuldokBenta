import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET = "a".repeat(40);
process.env.JWT_REFRESH_SECRET = "b".repeat(40);

const { default: adminRouter } = await import("./admin.js");
const { makeListUsers, makeUpdateUserPermissions, makeSetUserKioskWorkers } = await import(
  "../controllers/adminUsersController.js"
);
const { ACTIONS, makeAuditQuery } = await import("../utils/audit.js");
const { signAccessToken } = await import("../utils/tokens.js");
const { PERMISSIONS, ALL_PERMISSIONS } = await import("../utils/permissions.js");
const { fakeRes } = await import("../middleware/httpDoubles.js");

const runRouter = (router, method, url, headers = {}, body = {}) =>
  new Promise((resolve) => {
    const res = fakeRes();
    let ended = false;
    const origStatus = res.status.bind(res);
    const origJson = res.json.bind(res);
    res.status = (code) => origStatus(code);
    res.json = (payload) => {
      ended = true;
      origJson(payload);
      resolve({ statusCode: res.statusCode, body: res.body, passedThrough: false });
      return res;
    };

    const req = {
      method: method.toUpperCase(),
      url,
      originalUrl: `/api/admin${url}`,
      headers,
      body,
      header: (name) => headers[name.toLowerCase()],
      ip: "127.0.0.1",
    };

    router.handle(req, res, () => {
      if (!ended) {
        resolve({ statusCode: res.statusCode, body: res.body, passedThrough: true });
      }
    });
  });

const makeControllerReq = ({ params = {}, body = {}, user = { id: 1, role: "super_admin" } } = {}) => ({
  params,
  body,
  user,
  ip: "10.0.0.1",
});

describe("adminRouter permissions route & security boundary", () => {
  test("registers PUT /users/:id/permissions", () => {
    const hasRoute = adminRouter.stack.some(
      (layer) =>
        layer.route &&
        layer.route.path === "/users/:id/permissions" &&
        layer.route.methods.put === true
    );
    assert.equal(hasRoute, true);
  });

  test("rejects unauthenticated requests with 401 and non-super_admin roles with 403", async () => {
    const unauth = await runRouter(adminRouter, "PUT", "/users/5/permissions");
    assert.equal(unauth.statusCode, 401);

    const managerToken = signAccessToken(
      { id: 2, username: "mgr", role: "manager" },
      [1],
      ALL_PERMISSIONS
    );
    const mgrRes = await runRouter(adminRouter, "PUT", "/users/5/permissions", {
      authorization: `Bearer ${managerToken}`,
    });
    assert.equal(mgrRes.statusCode, 403);

    const workerToken = signAccessToken({ id: 3, username: "wrk", role: "worker" }, [1], []);
    const wrkRes = await runRouter(adminRouter, "PUT", "/users/5/permissions", {
      authorization: `Bearer ${workerToken}`,
    });
    assert.equal(wrkRes.statusCode, 403);
  });
});

describe("makeListUsers", () => {
  test("attaches resolved permissions and permission_overrides per user", async () => {
    const fakeDb = async (strings) => {
      const sqlText = strings.join(" ");
      if (sqlText.includes("FROM users u")) {
        return [
          {
            id: 1,
            username: "admin",
            full_name: "Admin",
            role: "super_admin",
            is_active: true,
            must_change_password: false,
            last_login_at: null,
            shop_ids: [],
          },
          {
            id: 2,
            username: "maria",
            full_name: "Maria",
            role: "manager",
            is_active: true,
            must_change_password: false,
            last_login_at: null,
            shop_ids: [1, 2],
          },
          {
            id: 3,
            username: "ana",
            full_name: "Ana",
            role: "worker",
            is_active: true,
            must_change_password: false,
            last_login_at: null,
            shop_ids: [1],
          },
        ];
      }
      if (sqlText.includes("FROM user_permissions")) {
        return [
          { user_id: 2, permission: PERMISSIONS.AUDIT_VIEW, granted: true },
          { user_id: 2, permission: PERMISSIONS.REPORTS_PNL, granted: false },
        ];
      }
      if (sqlText.includes("FROM kiosk_clock_in_workers")) {
        return [
          { kiosk_user_id: 3, worker_user_id: 10 },
          { kiosk_user_id: 3, worker_user_id: 11 },
        ];
      }
      return [];
    };

    const res = fakeRes();
    await makeListUsers(fakeDb)(makeControllerReq(), res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.length, 3);

    assert.deepEqual(res.body[0].permissions, [...ALL_PERMISSIONS].sort());
    assert.deepEqual(res.body[0].permission_overrides, {});
    assert.deepEqual(res.body[0].kiosk_worker_ids, []);

    assert.deepEqual(
      res.body[1].permissions,
      [PERMISSIONS.AUDIT_VIEW, PERMISSIONS.EXPENSES_MANAGE, PERMISSIONS.TRASH_VIEW].sort()
    );
    assert.deepEqual(res.body[1].permission_overrides, {
      [PERMISSIONS.AUDIT_VIEW]: true,
      [PERMISSIONS.REPORTS_PNL]: false,
    });
    assert.deepEqual(res.body[1].kiosk_worker_ids, []);

    assert.deepEqual(res.body[2].permissions, []);
    assert.deepEqual(res.body[2].permission_overrides, {});
    assert.deepEqual(res.body[2].kiosk_worker_ids, [10, 11]);
  });
});

describe("makeUpdateUserPermissions", () => {
  const buildFakeDb = ({ userRow = null, beforePerms = [] } = {}) => {
    const queries = [];
    let txBatches = [];

    const db = (strings, ...values) => {
      const sqlText = strings.join("?").replace(/\s+/g, " ").trim();
      const entry = { sqlText, values };
      queries.push(entry);

      if (sqlText.includes("SELECT * FROM users WHERE id =")) {
        return Promise.resolve(userRow ? [userRow] : []);
      }
      if (sqlText.includes("SELECT") && sqlText.includes("FROM user_permissions WHERE user_id =")) {
        return Promise.resolve(beforePerms);
      }
      if (sqlText.includes("UPDATE users SET token_version = token_version + 1")) {
        return {
          _tag: "update_user",
          values,
          result: [{ ...userRow, token_version: (userRow?.token_version ?? 0) + 1 }],
        };
      }
      return { _tag: "stmt", sqlText, values, result: [] };
    };

    db.transaction = async (stmts) => {
      txBatches.push(stmts);
      return stmts.map((s) => s?.result ?? []);
    };

    return { db, queries, txBatches };
  };

  test("returns 400 for invalid user id and 404 when user does not exist", async () => {
    const { db } = buildFakeDb();
    const handler = makeUpdateUserPermissions(db, makeAuditQuery(db));

    const badIdRes = fakeRes();
    await handler(makeControllerReq({ params: { id: "abc" }, body: { permissions: {} } }), badIdRes);
    assert.equal(badIdRes.statusCode, 400);

    const missingRes = fakeRes();
    await handler(makeControllerReq({ params: { id: "99" }, body: { permissions: {} } }), missingRes);
    assert.equal(missingRes.statusCode, 404);
  });

  test("refuses non-manager targets with 400", async () => {
    for (const role of ["worker", "super_admin"]) {
      const { db } = buildFakeDb({
        userRow: { id: 5, username: "u5", full_name: "U5", role, is_active: true },
      });
      const handler = makeUpdateUserPermissions(db, makeAuditQuery(db));
      const res = fakeRes();
      await handler(makeControllerReq({ params: { id: "5" }, body: { permissions: {} } }), res);
      assert.equal(res.statusCode, 400);
      assert.match(res.body.message, /Only manager accounts/i);
    }
  });

  test("refuses invalid permissions payload with 400", async () => {
    const { db } = buildFakeDb({
      userRow: { id: 5, username: "mgr", full_name: "Mgr", role: "manager", is_active: true },
    });
    const handler = makeUpdateUserPermissions(db, makeAuditQuery(db));

    for (const badBody of [
      {},
      { permissions: { "unknown.perm": true } },
      { permissions: { [PERMISSIONS.AUDIT_VIEW]: "yes" } },
    ]) {
      const res = fakeRes();
      await handler(makeControllerReq({ params: { id: "5" }, body: badBody }), res);
      assert.equal(res.statusCode, 400);
    }
  });

  test("updates overrides, bumps token_version, writes audit in transaction, and returns 200", async () => {
    const manager = {
      id: 7,
      username: "maria",
      full_name: "Maria Santos",
      role: "manager",
      is_active: true,
      must_change_password: false,
      last_login_at: null,
      token_version: 2,
      password_hash: "secret-hash",
    };

    const { db, txBatches } = buildFakeDb({
      userRow: manager,
      beforePerms: [{ permission: PERMISSIONS.TRASH_RESTORE, granted: true }],
    });
    const handler = makeUpdateUserPermissions(db, makeAuditQuery(db));

    const res = fakeRes();
    await handler(
      makeControllerReq({
        params: { id: "7" },
        user: { id: 1, username: "root", role: "super_admin" },
        body: {
          permissions: {
            [PERMISSIONS.AUDIT_VIEW]: true,
            [PERMISSIONS.REPORTS_PNL]: false,
          },
        },
      }),
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.password_hash, undefined);
    assert.equal(res.body.token_version, undefined);
    assert.equal(res.body.username, "maria");
    assert.deepEqual(res.body.permission_overrides, {
      [PERMISSIONS.AUDIT_VIEW]: true,
      [PERMISSIONS.REPORTS_PNL]: false,
    });
    assert.deepEqual(
      res.body.permissions,
      [PERMISSIONS.AUDIT_VIEW, PERMISSIONS.EXPENSES_MANAGE, PERMISSIONS.TRASH_VIEW].sort()
    );

    assert.equal(txBatches.length, 1);
    const batch = txBatches[0];
    // 1 UPDATE users + 1 DELETE user_permissions + 2 INSERT user_permissions + 1 audit_log INSERT
    assert.equal(batch.length, 5);
    assert.equal(batch[0]._tag, "update_user");
    assert.ok(batch[1].sqlText.includes("DELETE FROM user_permissions"));
    assert.ok(batch[2].sqlText.includes("INSERT INTO user_permissions"));
    assert.ok(batch[3].sqlText.includes("INSERT INTO user_permissions"));

    // Last query in transaction is auditQuery
    const auditValues = batch[4].values;
    assert.equal(auditValues[4], ACTIONS.user.permissionsChanged);
    assert.equal(auditValues[3], null); // shop_id is null
    assert.equal(auditValues[5], "user");
    assert.equal(auditValues[6], 7);
    assert.equal(auditValues[7], "maria");
    const parsedChanges = JSON.parse(auditValues[8]);
    assert.deepEqual(parsedChanges.before.overrides, { [PERMISSIONS.TRASH_RESTORE]: true });
    assert.deepEqual(parsedChanges.after.overrides, {
      [PERMISSIONS.AUDIT_VIEW]: true,
      [PERMISSIONS.REPORTS_PNL]: false,
    });
  });
});

describe("adminRouter kiosk-workers route & handler", () => {
  test("PUT /users/:id/kiosk-workers is registered and requires super_admin", async () => {
    const hasRoute = adminRouter.stack.some(
      (layer) =>
        layer.route &&
        layer.route.path === "/users/:id/kiosk-workers" &&
        layer.route.methods.put === true
    );
    assert.equal(hasRoute, true);

    const unauth = await runRouter(adminRouter, "PUT", "/users/2/kiosk-workers");
    assert.equal(unauth.statusCode, 401);

    const mgrToken = signAccessToken(
      { id: 2, username: "mgr", role: "manager" },
      [1],
      ALL_PERMISSIONS
    );
    const mgrRes = await runRouter(adminRouter, "PUT", "/users/2/kiosk-workers", {
      authorization: `Bearer ${mgrToken}`,
    });
    assert.equal(mgrRes.statusCode, 403);
  });

  test("makeSetUserKioskWorkers validates target/payload, replaces rows, and audits", async () => {
    const kioskUser = {
      id: 2,
      username: "spincredible-shop",
      full_name: "Spincredible Shop",
      role: "worker",
      is_active: true,
      must_change_password: false,
      last_login_at: null,
    };

    const buildDb = ({ userRow = kioskUser, targetRows = [], beforeIds = [] } = {}) => {
      const txBatches = [];
      const db = (strings, ...values) => {
        const sqlText = strings.join("?").replace(/\s+/g, " ").trim();
        if (sqlText.includes("SELECT * FROM users WHERE id =")) {
          return Promise.resolve(userRow ? [userRow] : []);
        }
        if (sqlText.includes("SELECT id, role FROM users WHERE id = ANY")) {
          return Promise.resolve(targetRows);
        }
        if (sqlText.includes("SELECT worker_user_id FROM kiosk_clock_in_workers")) {
          return Promise.resolve(beforeIds.map((id) => ({ worker_user_id: id })));
        }
        return { _tag: "stmt", sqlText, values, result: [] };
      };
      db.transaction = async (stmts) => {
        txBatches.push(stmts);
        return stmts.map((s) => s?.result ?? []);
      };
      return { db, txBatches };
    };

    // Non-worker target refused
    const nonWorker = buildDb({ userRow: { ...kioskUser, role: "manager" } });
    const nwRes = fakeRes();
    await makeSetUserKioskWorkers(nonWorker.db, makeAuditQuery(nonWorker.db))(
      makeControllerReq({ params: { id: "2" }, body: { worker_ids: [3] } }),
      nwRes
    );
    assert.equal(nwRes.statusCode, 400);

    // Self-inclusion refused
    const selfDb = buildDb();
    const selfRes = fakeRes();
    await makeSetUserKioskWorkers(selfDb.db, makeAuditQuery(selfDb.db))(
      makeControllerReq({ params: { id: "2" }, body: { worker_ids: [2, 3] } }),
      selfRes
    );
    assert.equal(selfRes.statusCode, 400);

    // Non-worker entry refused
    const badEntry = buildDb({ targetRows: [{ id: 5, role: "manager" }] });
    const beRes = fakeRes();
    await makeSetUserKioskWorkers(badEntry.db, makeAuditQuery(badEntry.db))(
      makeControllerReq({ params: { id: "2" }, body: { worker_ids: [5] } }),
      beRes
    );
    assert.equal(beRes.statusCode, 400);

    // Valid save replaces rows & writes audit
    const ok = buildDb({
      targetRows: [
        { id: 3, role: "worker" },
        { id: 4, role: "worker" },
      ],
      beforeIds: [3],
    });
    const okRes = fakeRes();
    await makeSetUserKioskWorkers(ok.db, makeAuditQuery(ok.db))(
      makeControllerReq({
        params: { id: "2" },
        user: { id: 1, username: "root", role: "super_admin" },
        body: { worker_ids: [4, 3, 3] },
      }),
      okRes
    );
    assert.equal(okRes.statusCode, 200);
    assert.deepEqual(okRes.body.kiosk_worker_ids, [3, 4]);
    assert.equal(ok.txBatches.length, 1);
    const batch = ok.txBatches[0];
    // 1 DELETE + 2 INSERT + 1 audit_log INSERT
    assert.equal(batch.length, 4);
    assert.ok(batch[0].sqlText.includes("DELETE FROM kiosk_clock_in_workers"));
    assert.equal(batch[3].values[4], ACTIONS.user.kioskWorkersChanged);
    const changes = JSON.parse(batch[3].values[8]);
    assert.deepEqual(changes.before.worker_ids, [3]);
    assert.deepEqual(changes.after.worker_ids, [3, 4]);
  });
});
