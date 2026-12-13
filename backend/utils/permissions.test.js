import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  PERMISSIONS,
  ALL_PERMISSIONS,
  MANAGER_DEFAULT_PERMISSIONS,
  isValidPermission,
  resolveEffectivePermissions,
  buildOverrideMap,
  parsePermissionOverridesPayload,
  loadUserPermissions,
} from "./permissions.js";

describe("PERMISSIONS registry", () => {
  test("freezes PERMISSIONS, ALL_PERMISSIONS, and MANAGER_DEFAULT_PERMISSIONS", () => {
    assert.equal(Object.isFrozen(PERMISSIONS), true);
    assert.equal(Object.isFrozen(ALL_PERMISSIONS), true);
    assert.equal(Object.isFrozen(MANAGER_DEFAULT_PERMISSIONS), true);

    assert.deepEqual(PERMISSIONS, {
      AUDIT_VIEW: "audit.view",
      TRASH_VIEW: "trash.view",
      TRASH_RESTORE: "trash.restore",
      SALES_CORRECT_DATES: "sales.correct_dates",
      WORKERS_MANAGE: "workers.manage",
      EXPENSES_MANAGE: "expenses.manage",
      REPORTS_PNL: "reports.pnl",
    });

    assert.deepEqual(MANAGER_DEFAULT_PERMISSIONS, [
      "trash.view",
      "expenses.manage",
      "reports.pnl",
    ]);
  });

  test("isValidPermission accepts only known keys and rejects prototype/arbitrary strings", () => {
    for (const key of ALL_PERMISSIONS) {
      assert.equal(isValidPermission(key), true);
    }
    for (const bad of [
      "",
      "admin.all",
      "toString",
      "constructor",
      "__proto__",
      null,
      undefined,
      42,
      {},
    ]) {
      assert.equal(isValidPermission(bad), false);
    }
  });
});

describe("resolveEffectivePermissions", () => {
  test("super_admin always gets all permissions sorted, ignoring overrides", () => {
    const expected = [...ALL_PERMISSIONS].sort();
    assert.deepEqual(resolveEffectivePermissions("super_admin"), expected);
    assert.deepEqual(
      resolveEffectivePermissions("super_admin", [
        { permission: PERMISSIONS.TRASH_VIEW, granted: false },
        { permission: PERMISSIONS.AUDIT_VIEW, granted: false },
      ]),
      expected
    );
  });

  test("worker and unknown roles always get empty array, ignoring overrides", () => {
    assert.deepEqual(resolveEffectivePermissions("worker"), []);
    assert.deepEqual(
      resolveEffectivePermissions("worker", [
        { permission: PERMISSIONS.AUDIT_VIEW, granted: true },
        { permission: PERMISSIONS.TRASH_VIEW, granted: true },
      ]),
      []
    );
    assert.deepEqual(resolveEffectivePermissions("unknown_role"), []);
  });

  test("manager starts from defaults and applies grants, revocations, and ignores unknown keys", () => {
    assert.deepEqual(
      resolveEffectivePermissions("manager"),
      [...MANAGER_DEFAULT_PERMISSIONS].sort()
    );

    const resolved = resolveEffectivePermissions("manager", [
      { permission: PERMISSIONS.AUDIT_VIEW, granted: true },
      { permission: PERMISSIONS.REPORTS_PNL, granted: false },
      { permission: "nonexistent.perm", granted: true },
      { permission: PERMISSIONS.WORKERS_MANAGE, granted: "not-a-boolean" },
    ]);

    assert.deepEqual(
      resolved,
      [PERMISSIONS.AUDIT_VIEW, PERMISSIONS.EXPENSES_MANAGE, PERMISSIONS.TRASH_VIEW].sort()
    );
  });

  test("P1: output is always sorted, deduplicated, and a subset of ALL_PERMISSIONS", () => {
    const anyOverride = fc.record({
      permission: fc.oneof(fc.constantFrom(...ALL_PERMISSIONS), fc.string()),
      granted: fc.oneof(fc.boolean(), fc.constant(null), fc.string()),
    });

    fc.assert(
      fc.property(
        fc.constantFrom("super_admin", "manager", "worker"),
        fc.array(anyOverride, { maxLength: 20 }),
        (role, rows) => {
          const resolved = resolveEffectivePermissions(role, rows);
          assert.deepEqual(resolved, [...resolved].sort());
          assert.equal(new Set(resolved).size, resolved.length);
          for (const perm of resolved) {
            assert.equal(isValidPermission(perm), true);
          }
          if (role === "super_admin") {
            assert.equal(resolved.length, ALL_PERMISSIONS.length);
          } else if (role === "worker") {
            assert.equal(resolved.length, 0);
          }
        }
      ),
      { numRuns: 300 }
    );
  });
});

describe("buildOverrideMap", () => {
  test("maps valid rows and ignores unknown keys or non-boolean grants", () => {
    assert.deepEqual(
      buildOverrideMap([
        { permission: PERMISSIONS.AUDIT_VIEW, granted: true },
        { permission: PERMISSIONS.REPORTS_PNL, granted: false },
        { permission: "bogus.key", granted: true },
        { permission: PERMISSIONS.TRASH_RESTORE, granted: "yes" },
      ]),
      {
        [PERMISSIONS.AUDIT_VIEW]: true,
        [PERMISSIONS.REPORTS_PNL]: false,
      }
    );
  });
});

describe("parsePermissionOverridesPayload", () => {
  test("accepts valid permission map including empty object", () => {
    assert.deepEqual(parsePermissionOverridesPayload({ permissions: {} }), {});
    assert.deepEqual(
      parsePermissionOverridesPayload({
        permissions: {
          [PERMISSIONS.AUDIT_VIEW]: true,
          [PERMISSIONS.REPORTS_PNL]: false,
        },
      }),
      {
        [PERMISSIONS.AUDIT_VIEW]: true,
        [PERMISSIONS.REPORTS_PNL]: false,
      }
    );
  });

  test("rejects non-object bodies, missing permissions, unknown keys, and non-boolean values with status 400", () => {
    const invalidPayloads = [
      null,
      undefined,
      [],
      "string",
      {},
      { permissions: null },
      { permissions: [] },
      { permissions: "audit.view" },
      { permissions: { "unknown.perm": true } },
      { permissions: { [PERMISSIONS.AUDIT_VIEW]: "true" } },
      { permissions: { [PERMISSIONS.AUDIT_VIEW]: 1 } },
      { permissions: { [PERMISSIONS.AUDIT_VIEW]: null } },
    ];

    for (const payload of invalidPayloads) {
      assert.throws(
        () => parsePermissionOverridesPayload(payload),
        (err) => err?.status === 400 && typeof err.message === "string"
      );
    }
  });
});

describe("loadUserPermissions", () => {
  test("does not query SQL for super_admin or worker", async () => {
    let queried = false;
    const fakeSql = async () => {
      queried = true;
      return [];
    };

    const adminPerms = await loadUserPermissions(fakeSql, 1, "super_admin");
    assert.deepEqual(adminPerms, [...ALL_PERMISSIONS].sort());
    assert.equal(queried, false);

    const workerPerms = await loadUserPermissions(fakeSql, 2, "worker");
    assert.deepEqual(workerPerms, []);
    assert.equal(queried, false);
  });

  test("queries user_permissions and resolves manager permissions", async () => {
    const captured = [];
    const fakeSql = async (strings, ...values) => {
      captured.push(values);
      return [
        { permission: PERMISSIONS.AUDIT_VIEW, granted: true },
        { permission: PERMISSIONS.TRASH_VIEW, granted: false },
      ];
    };

    const perms = await loadUserPermissions(fakeSql, 42, "manager");
    assert.deepEqual(captured, [[42]]);
    assert.deepEqual(
      perms,
      [PERMISSIONS.AUDIT_VIEW, PERMISSIONS.EXPENSES_MANAGE, PERMISSIONS.REPORTS_PNL].sort()
    );
  });
});
