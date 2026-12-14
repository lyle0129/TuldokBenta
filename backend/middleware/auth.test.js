import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

// See the note in utils/tokens.test.js for why the import is dynamic.
const ACCESS = "a".repeat(40);
const REFRESH = "b".repeat(40);

process.env.DATABASE_URL = "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET = ACCESS;
process.env.JWT_REFRESH_SECRET = REFRESH;

const { requireAuth, requireRole, requirePermission } = await import("./auth.js");
const { signAccessToken, signRefreshToken } = await import("../utils/tokens.js");
const { PERMISSIONS, MANAGER_DEFAULT_PERMISSIONS } = await import("../utils/permissions.js");
const { fakeReq, run } = await import("./httpDoubles.js");

const MARIA = { id: 12, username: "maria", role: "manager" };

describe("requireAuth", () => {
  test("populates req.user from a valid token", async () => {
    const req = fakeReq({ authorization: `Bearer ${signAccessToken(MARIA, [1, 3])}` });
    const { nexted } = await run(requireAuth, req);

    assert.equal(nexted, true);
    assert.deepEqual(req.user, {
      id: 12,
      username: "maria",
      role: "manager",
      shops: [1, 3],
    });
  });

  test("401s when no token is present", async () => {
    const { nexted, res } = await run(requireAuth, fakeReq());

    assert.equal(nexted, false);
    assert.equal(res.statusCode, 401);
  });

  test("401s on a malformed, forged or expired token", async () => {
    for (const header of [
      "Bearer not-a-token",
      "Bearer a.b.c",
      `Bearer ${signRefreshToken({ id: 12, token_version: 0 })}`, // right shape, wrong key
      signAccessToken(MARIA, [1]), // valid token, missing the Bearer prefix
      "Basic dXNlcjpwYXNz",
      "Bearer ",
    ]) {
      const { nexted, res } = await run(requireAuth, fakeReq({ authorization: header }));
      assert.equal(nexted, false, `expected a refusal for: ${header}`);
      assert.equal(res.statusCode, 401);
    }
  });

  test("keeps only the claims we put in the token", async () => {
    // req.user is assembled field by field rather than spread, so a claim that
    // is not ours cannot ride along into the controllers.
    const req = fakeReq({ authorization: `Bearer ${signAccessToken(MARIA, [1])}` });
    await run(requireAuth, req);

    assert.deepEqual(Object.keys(req.user).sort(), ["id", "role", "shops", "username"]);
  });

  test("attaches permissions onto req.user when present in token", async () => {
    const req = fakeReq({
      authorization: `Bearer ${signAccessToken(MARIA, [1], [PERMISSIONS.AUDIT_VIEW])}`,
    });
    const { nexted } = await run(requireAuth, req);

    assert.equal(nexted, true);
    assert.deepEqual(req.user.permissions, [PERMISSIONS.AUDIT_VIEW]);
  });
});

describe("P6 — arbitrary malformed/present Authorization headers always 401 under requireAuth", () => {
  test("holds for arbitrary header values", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (header) => {
        const req = fakeReq({ authorization: header });
        const { nexted, res } = runSync(requireAuth, req);

        assert.equal(nexted, false);
        assert.equal(res.statusCode, 401);
        assert.equal(req.user, undefined);
      })
    );
  });

  test("holds for the header shapes most likely to be tried on purpose", () => {
    const forged = signAccessToken({ id: 1, username: "root", role: "super_admin" }, [1]);
    const tampered = `${forged.slice(0, -1)}${forged.endsWith("X") ? "Y" : "X"}`;

    const attempts = [
      "Bearer",
      "Bearer ",
      "Bearer null",
      "Bearer undefined",
      "Bearer legacy",
      "Bearer a.b.c",
      `Bearer ${tampered}`,
      `Bearer ${signRefreshToken({ id: 12, token_version: 0 })}`,
      " ",
      "0",
    ];

    for (const header of attempts) {
      const req = fakeReq({ authorization: header });
      const { nexted, res } = runSync(requireAuth, req);

      assert.equal(nexted, false, `expected a refusal for: ${header}`);
      assert.equal(res.statusCode, 401);
      assert.equal(req.user, undefined);
    }
  });
});

function runSync(middleware, req) {
  const res = { statusCode: null, body: null };
  res.status = (code) => ((res.statusCode = code), res);
  res.json = (body) => ((res.body = body), res);

  let nexted = false;
  middleware(req, res, () => (nexted = true));
  return { nexted, res };
}

describe("requireRole", () => {
  test("lets a listed role through", async () => {
    const req = fakeReq();
    req.user = { role: "manager" };
    assert.equal((await run(requireRole("manager", "super_admin"), req)).nexted, true);
  });

  test("403s an unlisted role", async () => {
    const req = fakeReq();
    req.user = { role: "worker" };
    const { nexted, res } = await run(requireRole("manager", "super_admin"), req);

    assert.equal(nexted, false);
    assert.equal(res.statusCode, 403);
  });

  test("403s when there is no actor at all", async () => {
    // Defence in depth: requireRole is always mounted behind requireAuth, but a
    // route that forgot the guard must fail closed rather than read `undefined`
    // off nothing and throw a 500.
    const { nexted, res } = await run(requireRole("worker"), fakeReq());

    assert.equal(nexted, false);
    assert.equal(res.statusCode, 403);
  });
});

describe("requirePermission", () => {
  test("allows super_admin unconditionally", async () => {
    for (const perm of Object.values(PERMISSIONS)) {
      const req = fakeReq();
      req.user = { id: 1, role: "super_admin", permissions: [] };
      const { nexted } = await run(requirePermission(perm), req);
      assert.equal(nexted, true);
    }
  });

  test("allows manager with explicit grant and 403s manager with revoked default", async () => {
    const grantedReq = fakeReq();
    grantedReq.user = {
      id: 2,
      role: "manager",
      permissions: [PERMISSIONS.AUDIT_VIEW, PERMISSIONS.TRASH_VIEW],
    };
    assert.equal((await run(requirePermission(PERMISSIONS.AUDIT_VIEW), grantedReq)).nexted, true);

    const revokedReq = fakeReq();
    revokedReq.user = {
      id: 2,
      role: "manager",
      permissions: [],
    };
    const { nexted, res } = await run(requirePermission(PERMISSIONS.REPORTS_PNL), revokedReq);
    assert.equal(nexted, false);
    assert.equal(res.statusCode, 403);
  });

  test("falls back to MANAGER_DEFAULT_PERMISSIONS for legacy pre-v2 manager tokens", async () => {
    for (const defaultPerm of MANAGER_DEFAULT_PERMISSIONS) {
      const req = fakeReq();
      req.user = { id: 3, role: "manager" };
      assert.equal((await run(requirePermission(defaultPerm), req)).nexted, true);
    }

    const req = fakeReq();
    req.user = { id: 3, role: "manager" };
    const { nexted, res } = await run(requirePermission(PERMISSIONS.AUDIT_VIEW), req);
    assert.equal(nexted, false);
    assert.equal(res.statusCode, 403);
  });

  test("always 403s workers and missing req.user", async () => {
    for (const perm of Object.values(PERMISSIONS)) {
      const normalWorker = fakeReq();
      normalWorker.user = { id: 4, role: "worker", permissions: [] };
      const r1 = await run(requirePermission(perm), normalWorker);
      assert.equal(r1.nexted, false);
      assert.equal(r1.res.statusCode, 403);

      const legacyWorker = fakeReq();
      legacyWorker.user = { id: 5, role: "worker" };
      const r2 = await run(requirePermission(perm), legacyWorker);
      assert.equal(r2.nexted, false);
      assert.equal(r2.res.statusCode, 403);
    }

    const missing = await run(requirePermission(PERMISSIONS.TRASH_VIEW), fakeReq());
    assert.equal(missing.nexted, false);
    assert.equal(missing.res.statusCode, 403);
  });

  test("accepts multiple permissions via .some(...) matching requireRole(...roles)", async () => {
    const guard = requirePermission(PERMISSIONS.EXPENSES_MANAGE, PERMISSIONS.REPORTS_PNL);

    const firstOnly = fakeReq();
    firstOnly.user = { id: 10, role: "manager", permissions: [PERMISSIONS.EXPENSES_MANAGE] };
    assert.equal((await run(guard, firstOnly)).nexted, true);

    const secondOnly = fakeReq();
    secondOnly.user = { id: 11, role: "manager", permissions: [PERMISSIONS.REPORTS_PNL] };
    assert.equal((await run(guard, secondOnly)).nexted, true);

    const neither = fakeReq();
    neither.user = { id: 12, role: "manager", permissions: [PERMISSIONS.TRASH_VIEW] };
    const denied = await run(guard, neither);
    assert.equal(denied.nexted, false);
    assert.equal(denied.res.statusCode, 403);

    const legacyMatch = fakeReq();
    legacyMatch.user = { id: 13, role: "manager" };
    assert.equal(
      (await run(requirePermission(PERMISSIONS.AUDIT_VIEW, PERMISSIONS.EXPENSES_MANAGE), legacyMatch))
        .nexted,
      true
    );

    const legacyNoMatch = fakeReq();
    legacyNoMatch.user = { id: 14, role: "manager" };
    assert.equal(
      (await run(requirePermission(PERMISSIONS.AUDIT_VIEW, PERMISSIONS.TRASH_RESTORE), legacyNoMatch))
        .nexted,
      false
    );

    const worker = fakeReq();
    worker.user = { id: 15, role: "worker", permissions: [PERMISSIONS.EXPENSES_MANAGE] };
    assert.equal((await run(guard, worker)).nexted, false);
  });
});
