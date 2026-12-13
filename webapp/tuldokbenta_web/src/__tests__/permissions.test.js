/**
 * Subject: utils/permissions.js
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  MANAGER_DEFAULT_PERMISSIONS,
  PERMISSION_DEFINITIONS,
  PERMISSIONS,
  hasPermission,
  initialPermissionMap,
} from "../utils/permissions";

const ALL_PERMS = Object.values(PERMISSIONS);

describe("PERMISSIONS registry & defaults", () => {
  it("defines all 7 expected permission keys and 3 manager defaults", () => {
    expect(ALL_PERMS.sort()).toEqual(
      [
        "audit.view",
        "expenses.manage",
        "reports.pnl",
        "sales.correct_dates",
        "trash.restore",
        "trash.view",
        "workers.manage",
      ].sort()
    );

    expect([...MANAGER_DEFAULT_PERMISSIONS].sort()).toEqual(
      ["expenses.manage", "reports.pnl", "trash.view"].sort()
    );

    expect(PERMISSION_DEFINITIONS.map((d) => d.key).sort()).toEqual(
      ALL_PERMS.sort()
    );
    expect(
      PERMISSION_DEFINITIONS.filter((d) => d.defaultForManager)
        .map((d) => d.key)
        .sort()
    ).toEqual([...MANAGER_DEFAULT_PERMISSIONS].sort());
  });
});

describe("hasPermission", () => {
  it("always returns true for super_admin regardless of user.permissions", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_PERMS),
        fc.constantFrom(undefined, [], ["audit.view"]),
        (perm, permissions) => {
          expect(hasPermission({ role: "super_admin", permissions }, perm)).toBe(
            true
          );
        }
      )
    );
  });

  it("always returns false for worker or null user", () => {
    fc.assert(
      fc.property(fc.constantFrom(...ALL_PERMS), (perm) => {
        expect(hasPermission({ role: "worker", permissions: ALL_PERMS }, perm)).toBe(
          false
        );
        expect(hasPermission(null, perm)).toBe(false);
        expect(hasPermission(undefined, perm)).toBe(false);
      })
    );
  });

  it("falls back to MANAGER_DEFAULT_PERMISSIONS when manager.permissions is undefined", () => {
    for (const perm of ALL_PERMS) {
      expect(hasPermission({ role: "manager" }, perm)).toBe(
        MANAGER_DEFAULT_PERMISSIONS.includes(perm)
      );
    }
  });

  it("respects explicit manager.permissions array (including empty array)", () => {
    fc.assert(
      fc.property(
        fc.subarray(ALL_PERMS),
        fc.constantFrom(...ALL_PERMS),
        (granted, checked) => {
          const user = { role: "manager", permissions: granted };
          expect(hasPermission(user, checked)).toBe(granted.includes(checked));
        }
      )
    );
  });
});

describe("initialPermissionMap", () => {
  it("hydrates from resolved user.permissions when present", () => {
    const map = initialPermissionMap({
      permissions: [PERMISSIONS.AUDIT_VIEW, PERMISSIONS.TRASH_RESTORE],
    });
    expect(map[PERMISSIONS.AUDIT_VIEW]).toBe(true);
    expect(map[PERMISSIONS.TRASH_RESTORE]).toBe(true);
    expect(map[PERMISSIONS.TRASH_VIEW]).toBe(false);
  });

  it("falls back to defaults + overrides when permissions array is absent", () => {
    const map = initialPermissionMap({
      permission_overrides: [
        { permission: PERMISSIONS.AUDIT_VIEW, granted: true },
        { permission: PERMISSIONS.TRASH_VIEW, granted: false },
      ],
    });
    expect(map[PERMISSIONS.AUDIT_VIEW]).toBe(true);
    expect(map[PERMISSIONS.TRASH_VIEW]).toBe(false);
    expect(map[PERMISSIONS.EXPENSES_MANAGE]).toBe(true);
    expect(map[PERMISSIONS.REPORTS_PNL]).toBe(true);
  });
});
