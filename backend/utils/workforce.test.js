import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  MAX_FOLD_COUNT,
  MAX_SHIFT_LABEL_LENGTH,
  MAX_SCHEDULE_NOTES_LENGTH,
  DEFAULT_PAY_PROFILE,
  validateFoldCount,
  validatePayProfile,
  parsePositiveIntId,
  canActorManageWorker,
  formatPayProfileRow,
  parseMonthParam,
  isValidIsoDate,
  parseScheduleEntries,
  formatScheduleRow,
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

describe("parseMonthParam", () => {
  test("parses valid YYYY-MM months including leap-year February", () => {
    assert.deepEqual(parseMonthParam("2024-02"), {
      month: "2024-02",
      startDate: "2024-02-01",
      endDate: "2024-02-29",
      daysInMonth: 29,
    });
    assert.deepEqual(parseMonthParam("2025-02"), {
      month: "2025-02",
      startDate: "2025-02-01",
      endDate: "2025-02-28",
      daysInMonth: 28,
    });
    assert.deepEqual(parseMonthParam("2026-12"), {
      month: "2026-12",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      daysInMonth: 31,
    });
  });

  test("throws 400 error on invalid month strings or non-strings", () => {
    for (const bad of [
      "",
      "2026",
      "2026-00",
      "2026-13",
      "2026-1",
      "2026/12",
      "2026-12-01",
      "1899-12",
      null,
      undefined,
      202612,
    ]) {
      assert.throws(
        () => parseMonthParam(bad),
        (err) => err?.status === 400,
        `expected ${String(bad)} to throw 400`
      );
    }
  });

  test("property: every valid year/month in [1970..2099] produces consistent bounds", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1970, max: 2099 }),
        fc.integer({ min: 1, max: 12 }),
        (year, monthNum) => {
          const month = `${year}-${String(monthNum).padStart(2, "0")}`;
          const info = parseMonthParam(month);
          assert.equal(info.month, month);
          assert.equal(info.startDate, `${month}-01`);
          assert.ok(info.daysInMonth >= 28 && info.daysInMonth <= 31);
          assert.equal(isValidIsoDate(info.endDate), true);
          assert.equal(
            isValidIsoDate(`${month}-${String(info.daysInMonth + 1).padStart(2, "0")}`),
            false
          );
        }
      )
    );
  });
});

describe("parseScheduleEntries", () => {
  const dec2026 = parseMonthParam("2026-12");

  test("validates upserts and deletes and deduplicates preserving latest cell edit", () => {
    const res = parseScheduleEntries(
      [
        {
          user_id: "5",
          duty_date: "2026-12-01",
          shift_label: "  Full Day  ",
          start_time: "08:00",
          end_time: "17:00:00",
          notes: "  Opening branch  ",
        },
        {
          user_id: 5,
          duty_date: "2026-12-01",
          shift_label: "Half Day",
          start_time: "08:00",
          end_time: "12:00",
          notes: "   ",
        },
        {
          user_id: 6,
          duty_date: "2026-12-02",
          shift_label: "Closing",
        },
        {
          user_id: 6,
          duty_date: "2026-12-02",
          action: "delete",
        },
      ],
      dec2026
    );

    assert.equal(res.entries.length, 2);
    assert.deepEqual(res.upserts, [
      {
        user_id: 5,
        duty_date: "2026-12-01",
        action: "upsert",
        shift_label: "Half Day",
        start_time: "08:00",
        end_time: "12:00",
        notes: null,
      },
    ]);
    assert.deepEqual(res.deletes, [
      {
        user_id: 6,
        duty_date: "2026-12-02",
        action: "delete",
      },
    ]);
  });

  test("rejects out-of-month dates, invalid dates, bad labels, bad times, and oversized notes", () => {
    const invalidPayloads = [
      [],
      null,
      [{ user_id: 0, duty_date: "2026-12-01", shift_label: "Full Day" }],
      [{ user_id: 1, duty_date: "2026-11-30", shift_label: "Full Day" }],
      [{ user_id: 1, duty_date: "2026-02-29", shift_label: "Full Day" }],
      [{ user_id: 1, duty_date: "2026-12-01", action: "replace", shift_label: "Full Day" }],
      [{ user_id: 1, duty_date: "2026-12-01", shift_label: "   " }],
      [{ user_id: 1, duty_date: "2026-12-01", shift_label: "x".repeat(MAX_SHIFT_LABEL_LENGTH + 1) }],
      [{ user_id: 1, duty_date: "2026-12-01", shift_label: "Full Day", start_time: "25:00" }],
      [{ user_id: 1, duty_date: "2026-12-01", shift_label: "Full Day", end_time: "08:60" }],
      [
        {
          user_id: 1,
          duty_date: "2026-12-01",
          shift_label: "Full Day",
          notes: "n".repeat(MAX_SCHEDULE_NOTES_LENGTH + 1),
        },
      ],
    ];

    for (const payload of invalidPayloads) {
      assert.throws(
        () => parseScheduleEntries(payload, dec2026),
        (err) => err?.status === 400
      );
    }
  });

  test("property: deduplicated result has unique (user_id, duty_date) keys and latest action wins", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            user_id: fc.integer({ min: 1, max: 5 }),
            day: fc.integer({ min: 1, max: 31 }),
            action: fc.constantFrom("upsert", "delete"),
            shift_label: fc.constantFrom("Full Day", "Half Day", "Opening", "Closing", "Off"),
          }),
          { minLength: 1, maxLength: 40 }
        ),
        (rawList) => {
          const entries = rawList.map((item) => ({
            user_id: item.user_id,
            duty_date: `2026-12-${String(item.day).padStart(2, "0")}`,
            action: item.action,
            ...(item.action === "upsert" ? { shift_label: item.shift_label } : {}),
          }));
          const parsed = parseScheduleEntries(entries, dec2026);
          const keys = parsed.entries.map((e) => `${e.user_id}:${e.duty_date}`);
          assert.equal(new Set(keys).size, keys.length);
          assert.equal(parsed.upserts.length + parsed.deletes.length, parsed.entries.length);

          // Verify last occurrence won for every cell
          const expectedLast = new Map();
          for (const e of entries) {
            expectedLast.set(`${e.user_id}:${e.duty_date}`, e.action);
          }
          for (const e of parsed.entries) {
            assert.equal(e.action, expectedLast.get(`${e.user_id}:${e.duty_date}`));
          }
        }
      )
    );
  });
});

describe("formatScheduleRow", () => {
  test("normalizes dates, numeric ids, and nullable time strings", () => {
    const row = formatScheduleRow({
      id: "12",
      shop_id: "3",
      user_id: "9",
      duty_date: "2026-12-15",
      shift_label: "Opening",
      start_time: "07:30:00",
      end_time: null,
      notes: "Bring keys",
      created_by: "2",
    });

    assert.deepEqual(row, {
      id: 12,
      shop_id: 3,
      shop_name: null,
      user_id: 9,
      duty_date: "2026-12-15",
      shift_label: "Opening",
      start_time: "07:30:00",
      end_time: null,
      notes: "Bring keys",
      created_by: 2,
      created_at: null,
      updated_at: null,
    });
  });
});
