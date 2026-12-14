import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  MAX_FOLD_COUNT,
  DEFAULT_PAY_PROFILE,
  validateFoldCount,
  validatePayProfile,
  parsePositiveIntId,
  canActorManageWorker,
  formatPayProfileRow,
} from "./workforce.js";

describe("validateFoldCount", () => {
  test("accepts integers in [0, 1000] including numeric strings", () => {
    for (const input of [0, 1, 2, 1000, "0", "5", "1000"]) {
      const res = validateFoldCount(input);
      assert.equal(res.ok, true, `expected ${String(input)} to pass`);
      assert.equal(res.value, Number(input));
    }
  });

  test("rejects negatives, decimals, over-limit, booleans, objects, and blanks", () => {
    for (const bad of [-1, 1.5, 1001, "", "   ", null, undefined, true, false, {}, [], NaN, Infinity, "abc"]) {
      const res = validateFoldCount(bad);
      assert.equal(res.ok, false, `expected ${String(bad)} to fail`);
    }
  });

  test("property: accepts all integers 0..1000 and rejects out-of-range integers", () => {
    fc.assert(
      fc.property(fc.integer({ min: -5000, max: 5000 }), (n) => {
        const res = validateFoldCount(n);
        assert.equal(res.ok, n >= 0 && n <= MAX_FOLD_COUNT);
      })
    );
  });
});

describe("validatePayProfile", () => {
  test("applies defaults for omitted fields and validates valid values", () => {
    const res = validatePayProfile({ daily_rate: 550, fold_rate: "12.5" });
    assert.equal(res.ok, true);
    assert.deepEqual(res.value, {
      daily_rate: 550,
      ot_hourly_rate: 0,
      fold_rate: 12.5,
      standard_shift_hours: 8,
      half_day_threshold_hours: 4,
    });
  });

  test("rejects negative rates, invalid shift hours, and half_day > standard_shift", () => {
    assert.equal(validatePayProfile({ daily_rate: -1 }).ok, false);
    assert.equal(validatePayProfile({ ot_hourly_rate: -0.01 }).ok, false);
    assert.equal(validatePayProfile({ fold_rate: -5 }).ok, false);
    assert.equal(validatePayProfile({ standard_shift_hours: 0 }).ok, false);
    assert.equal(validatePayProfile({ standard_shift_hours: 24.5 }).ok, false);
    assert.equal(validatePayProfile({ half_day_threshold_hours: -1 }).ok, false);
    assert.equal(
      validatePayProfile({ standard_shift_hours: 6, half_day_threshold_hours: 6.5 }).ok,
      false
    );
    assert.equal(validatePayProfile({ daily_rate: null }).ok, false);
    assert.equal(validatePayProfile({ daily_rate: "" }).ok, false);
    assert.equal(validatePayProfile(null).ok, false);
  });

  test("property: valid rates and hours round-trip within invariants", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500000 }),
        fc.integer({ min: 0, max: 100000 }),
        fc.integer({ min: 0, max: 50000 }),
        fc.integer({ min: 1, max: 2400 }),
        fc.integer({ min: 0, max: 2400 }),
        (dailyCents, otCents, foldCents, shiftHundredths, halfHundredths) => {
          const standard = shiftHundredths / 100;
          const half = Math.min(halfHundredths / 100, standard);
          const res = validatePayProfile({
            daily_rate: dailyCents / 100,
            ot_hourly_rate: otCents / 100,
            fold_rate: foldCents / 100,
            standard_shift_hours: standard,
            half_day_threshold_hours: half,
          });
          assert.equal(res.ok, true);
          assert.ok(res.value.standard_shift_hours > 0 && res.value.standard_shift_hours <= 24);
          assert.ok(
            res.value.half_day_threshold_hours >= 0 &&
              res.value.half_day_threshold_hours <= res.value.standard_shift_hours
          );
        }
      )
    );
  });
});

describe("parsePositiveIntId", () => {
  test("parses positive integers only", () => {
    assert.equal(parsePositiveIntId("42"), 42);
    assert.equal(parsePositiveIntId(7), 7);
    assert.equal(parsePositiveIntId("0"), null);
    assert.equal(parsePositiveIntId("-3"), null);
    assert.equal(parsePositiveIntId("3.14"), null);
    assert.equal(parsePositiveIntId("abc"), null);
    assert.equal(parsePositiveIntId(""), null);
  });
});

describe("canActorManageWorker", () => {
  test("allows super_admin to manage any worker", () => {
    assert.equal(
      canActorManageWorker({ id: 1, role: "super_admin" }, { role: "worker", manager_id: 99 }),
      true
    );
  });

  test("allows manager to manage unassigned or own workers, denies others", () => {
    const manager = { id: 10, role: "manager" };
    assert.equal(canActorManageWorker(manager, { role: "worker", manager_id: null }), true);
    assert.equal(canActorManageWorker(manager, { role: "worker", manager_id: 10 }), true);
    assert.equal(canActorManageWorker(manager, { role: "worker", manager_id: 11 }), false);
  });

  test("denies workers and non-worker targets", () => {
    assert.equal(
      canActorManageWorker({ id: 5, role: "worker" }, { role: "worker", manager_id: null }),
      false
    );
    assert.equal(
      canActorManageWorker({ id: 1, role: "super_admin" }, { role: "manager", manager_id: null }),
      false
    );
  });
});

describe("formatPayProfileRow", () => {
  test("defaults missing profile fields and strips sensitive user columns", () => {
    const formatted = formatPayProfileRow({
      user_id: "5",
      username: "ana",
      full_name: "Ana Santos",
      role: "worker",
      is_active: true,
      manager_id: null,
      password_hash: "secret-hash",
      token_version: 3,
      profile_id: null,
      daily_rate: null,
      ot_hourly_rate: null,
      fold_rate: null,
      standard_shift_hours: null,
      half_day_threshold_hours: null,
    });

    assert.deepEqual(formatted, {
      user_id: 5,
      username: "ana",
      full_name: "Ana Santos",
      role: "worker",
      is_active: true,
      manager_id: null,
      has_profile: false,
      ...DEFAULT_PAY_PROFILE,
      updated_by: null,
      updated_at: null,
    });
    assert.equal("password_hash" in formatted, false);
    assert.equal("token_version" in formatted, false);
  });
});
