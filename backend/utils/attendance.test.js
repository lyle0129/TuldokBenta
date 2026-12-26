import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  DEFAULT_SHOP_TIMEZONE,
  computeDailyFoldSplit,
  computeSaleFolds,
  computeShiftSuggestion,
  formatAttendanceRow,
  localDateInTimeZone,
  normalizeDeleteReason,
  parseDateRange,
  round2,
  toUtcIso,
  validateManagerAttendanceCreate,
  validateManagerAttendanceUpdate,
} from "./attendance.js";

describe("attendance timezone & date helpers", () => {
  test("localDateInTimeZone resolves Asia/Manila calendar date across UTC midnight", () => {
    // 2026-12-14 20:30:00Z is 2026-12-15 04:30:00 in Asia/Manila (+08:00)
    const utcEvening = new Date("2026-12-14T20:30:00.000Z");
    assert.equal(
      localDateInTimeZone(utcEvening, DEFAULT_SHOP_TIMEZONE),
      "2026-12-15"
    );
    // 2026-12-14 15:59:59Z is 2026-12-14 23:59:59 in Asia/Manila
    assert.equal(
      localDateInTimeZone("2026-12-14T15:59:59.000Z", DEFAULT_SHOP_TIMEZONE),
      "2026-12-14"
    );
  });

  test("toUtcIso normalizes bare PostgreSQL TIMESTAMP strings as UTC", () => {
    assert.equal(
      toUtcIso("2026-12-14 08:30:00"),
      "2026-12-14T08:30:00.000Z"
    );
    assert.equal(
      toUtcIso("2026-12-14T08:30:00+08:00"),
      "2026-12-14T00:30:00.000Z"
    );
    assert.equal(toUtcIso(null), null);
  });

  test("parseDateRange resolves defaults and rejects invalid/reversed/oversized ranges", () => {
    const fixedNow = () => new Date("2026-12-14T10:00:00Z");
    assert.deepEqual(parseDateRange({}, { now: fixedNow }), {
      from: "2026-12-01",
      to: "2026-12-14",
    });

    assert.deepEqual(
      parseDateRange({ from: "2026-12-10", to: "2026-12-12" }, { now: fixedNow }),
      { from: "2026-12-10", to: "2026-12-12" }
    );

    assert.throws(
      () => parseDateRange({ from: "2026-12-20", to: "2026-12-10" }),
      { status: 400 }
    );
    assert.throws(
      () => parseDateRange({ from: "2026-02-30", to: "2026-03-01" }),
      { status: 400 }
    );
    assert.throws(
      () => parseDateRange({ from: "2025-01-01", to: "2026-12-31" }),
      { status: 400 }
    );
  });
});

describe("computeShiftSuggestion", () => {
  test("computes zero, half-day, full-day, OT, and cross-midnight shifts", () => {
    // 0 net hours (4h shift with 240m break)
    assert.deepEqual(
      computeShiftSuggestion({
        time_in: "2026-12-14T00:00:00Z",
        time_out: "2026-12-14T04:00:00Z",
        break_minutes: 240,
      }),
      { net_hours: 0, day_fraction: 0, ot_hours: 0 }
    );

    // Exactly at half-day threshold (4.0h) -> 0.50 day, 0 OT
    assert.deepEqual(
      computeShiftSuggestion({
        time_in: "2026-12-14T00:00:00Z",
        time_out: "2026-12-14T04:30:00Z",
        break_minutes: 30,
      }),
      { net_hours: 4, day_fraction: 0.5, ot_hours: 0 }
    );

    // 8.0h net -> 1.00 day, 0 OT
    assert.deepEqual(
      computeShiftSuggestion({
        time_in: "2026-12-14T00:00:00Z",
        time_out: "2026-12-14T09:00:00Z",
        break_minutes: 60,
      }),
      { net_hours: 8, day_fraction: 1, ot_hours: 0 }
    );

    // Cross-midnight overnight shift: 22:00 Dec 14 to 08:30 Dec 15 (30m break = 10h net -> 2h OT)
    assert.deepEqual(
      computeShiftSuggestion({
        time_in: "2026-12-14T14:00:00Z",
        time_out: "2026-12-15T00:30:00Z",
        break_minutes: 30,
        standard_shift_hours: 8,
        half_day_threshold_hours: 4,
      }),
      { net_hours: 10, day_fraction: 1, ot_hours: 2 }
    );
  });

  test("property: day_fraction is always in {0, 0.5, 1} and ot_hours >= 0", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100000 }),
        fc.integer({ min: -120, max: 1440 }),
        fc.integer({ min: 0, max: 180 }),
        fc.integer({ min: 4, max: 12 }),
        fc.integer({ min: 1, max: 4 }),
        (startOffsetMin, durationMin, breakMin, stdHours, halfHours) => {
          const inTime = new Date(
            Date.UTC(2026, 11, 1, 0, 0, 0) + startOffsetMin * 60000
          );
          const outTime = new Date(inTime.getTime() + durationMin * 60000);
          const res = computeShiftSuggestion({
            time_in: inTime,
            time_out: outTime,
            break_minutes: breakMin,
            standard_shift_hours: stdHours,
            half_day_threshold_hours: halfHours,
          });

          assert.ok([0, 0.5, 1].includes(res.day_fraction));
          assert.ok(res.ot_hours >= 0);
          assert.ok(res.net_hours >= 0);
          if (res.day_fraction < 1) {
            assert.equal(res.ot_hours, 0);
          }
          if (res.net_hours > stdHours) {
            assert.equal(res.ot_hours, round2(res.net_hours - stdHours));
          }
        }
      ),
      { numRuns: 200 }
    );
  });
});

describe("computeSaleFolds & computeDailyFoldSplit", () => {
  test("computes folds using line snapshot first, then serviceFoldMap fallback, ignoring products", () => {
    const serviceFoldMap = new Map([
      ["Full Service", 1],
      ["Fold", 1],
      ["Wash", 0],
    ]);

    const foldsByDate = computeSaleFolds(
      [
        {
          work_date: "2026-12-14",
          items: [
            { type: "service", service_name: "Full Service", qty: 3, fold_count: 2 },
            { type: "service", service_name: "Fold", qty: 4 },
            { type: "service", service_name: "Wash", qty: 5 },
            { type: "product", name: "Detergent", qty: 10, fold_count: 99 },
          ],
        },
        {
          work_date: "2026-12-14",
          items: JSON.stringify([
            { type: "service", service_name: "Full Service", qty: 2 },
            // Stale 0 snapshot should fall back to serviceFoldMap (Full Service = 1)
            { type: "service", service_name: "Full Service", qty: 3, fold_count: 0 },
          ]),
        },
      ],
      serviceFoldMap
    );

    // (3*2) + (4*1) + (2*1) + (3*1) = 15
    assert.equal(foldsByDate.get("2026-12-14"), 15);
  });

  test("splits folds equally across on-duty workers and respects fold_share_override", () => {
    assert.deepEqual(
      computeDailyFoldSplit({
        shopDayFolds: 25,
        onDutyCount: 2,
        dayFraction: 1,
        foldShareOverride: null,
      }),
      {
        shop_day_folds: 25,
        on_duty_count: 2,
        auto_fold_share: 12.5,
        effective_fold_share: 12.5,
      }
    );

    // Override of 0 takes precedence over auto_fold_share
    assert.deepEqual(
      computeDailyFoldSplit({
        shopDayFolds: 25,
        onDutyCount: 2,
        dayFraction: 1,
        foldShareOverride: 0,
      }),
      {
        shop_day_folds: 25,
        on_duty_count: 2,
        auto_fold_share: 12.5,
        effective_fold_share: 0,
      }
    );

    // Absent / 0 day_fraction receives 0 auto_fold_share
    assert.deepEqual(
      computeDailyFoldSplit({
        shopDayFolds: 25,
        onDutyCount: 2,
        dayFraction: 0,
        foldShareOverride: null,
      }),
      {
        shop_day_folds: 25,
        on_duty_count: 2,
        auto_fold_share: 0,
        effective_fold_share: 0,
      }
    );

    // Remainder pooling: 20 folds across 3 workers, 1st overridden to 4 -> others get 8 each
    assert.deepEqual(
      computeDailyFoldSplit({
        shopDayFolds: 20,
        onDutyCount: 3,
        dayFraction: 1,
        foldShareOverride: null,
        overriddenFoldsSum: 4,
        nonOverriddenOnDutyCount: 2,
      }),
      {
        shop_day_folds: 20,
        on_duty_count: 3,
        auto_fold_share: 8,
        effective_fold_share: 8,
      }
    );

    // Overridden worker keeps baseline auto_fold_share reference and exact override
    assert.deepEqual(
      computeDailyFoldSplit({
        shopDayFolds: 20,
        onDutyCount: 3,
        dayFraction: 1,
        foldShareOverride: 4,
        overriddenFoldsSum: 4,
        nonOverriddenOnDutyCount: 2,
      }),
      {
        shop_day_folds: 20,
        on_duty_count: 3,
        auto_fold_share: 6.67,
        effective_fold_share: 4,
      }
    );
  });

  test("property: auto_fold_share * on_duty_count approximates shopDayFolds within rounding tolerance", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 1, max: 20 }),
        (folds, onDuty) => {
          const split = computeDailyFoldSplit({
            shopDayFolds: folds,
            onDutyCount: onDuty,
            dayFraction: 1,
            foldShareOverride: null,
          });
          assert.ok(split.auto_fold_share >= 0);
          assert.equal(split.effective_fold_share, split.auto_fold_share);
          const diff = Math.abs(split.auto_fold_share * onDuty - folds);
          assert.ok(diff <= 0.01 * onDuty + 1e-9);
        }
      ),
      { numRuns: 150 }
    );
  });
});

describe("manager attendance validators & row formatter", () => {
  test("validateManagerAttendanceCreate derives work_date in shopTimezone when omitted and rejects reversed times", () => {
    const valid = validateManagerAttendanceCreate({
      user_id: 10,
      time_in: "2026-12-14T20:00:00Z", // 2026-12-15 04:00 Asia/Manila
      time_out: "2026-12-15T04:00:00Z",
      break_minutes: 30,
      day_fraction: 0.5,
      ot_hours: 1.25,
      fold_share_override: 8,
      notes: "  Night coverage  ",
    });

    assert.equal(valid.work_date, "2026-12-15");
    assert.equal(valid.day_fraction, 0.5);
    assert.equal(valid.ot_hours, 1.25);
    assert.equal(valid.fold_share_override, 8);
    assert.equal(valid.notes, "Night coverage");

    assert.throws(
      () =>
        validateManagerAttendanceCreate({
          user_id: 10,
          work_date: "2026-12-14",
          time_in: "2026-12-14T10:00:00Z",
          time_out: "2026-12-14T08:00:00Z",
        }),
      { status: 400 }
    );
  });

  test("validateManagerAttendanceUpdate forbids deleted_at mutation and normalizes delete reason", () => {
    assert.throws(
      () =>
        validateManagerAttendanceUpdate({
          deleted_at: "2026-12-14T00:00:00Z",
        }),
      { status: 400 }
    );

    const parsed = validateManagerAttendanceUpdate({
      day_fraction: 0.5,
      fold_share_override: null,
      notes: "",
    });
    assert.equal(parsed.hasExplicitDayFraction, true);
    assert.equal(parsed.hasExplicitOtHours, false);
    assert.equal(parsed.patch.day_fraction, 0.5);
    assert.equal(parsed.patch.fold_share_override, null);
    assert.equal(parsed.patch.notes, null);

    assert.equal(normalizeDeleteReason("  Duplicate entry  "), "Duplicate entry");
    assert.equal(normalizeDeleteReason("   "), null);
  });

  test("formatAttendanceRow formats fields cleanly without leaking extra columns", () => {
    const formatted = formatAttendanceRow({
      id: "42",
      shop_id: "3",
      shop_name: "Main",
      user_id: "7",
      username: "ana",
      full_name: "Ana Santos",
      work_date: "2026-12-14",
      time_in: "2026-12-14 00:00:00",
      time_out: "2026-12-14 09:00:00",
      break_minutes: "60",
      day_fraction: "1.00",
      ot_hours: "0.00",
      fold_share_override: null,
      commission_overrides: {},
      source: "worker",
      notes: "Morning",
      edited_by: null,
      created_at: "2026-12-14 00:00:00",
      updated_at: "2026-12-14 09:00:00",
    });

    assert.deepEqual(formatted, {
      id: 42,
      shop_id: 3,
      shop_name: "Main",
      user_id: 7,
      username: "ana",
      full_name: "Ana Santos",
      work_date: "2026-12-14",
      time_in: "2026-12-14T00:00:00.000Z",
      time_out: "2026-12-14T09:00:00.000Z",
      break_minutes: 60,
      day_fraction: 1,
      ot_hours: 0,
      fold_share_override: null,
      commission_overrides: {},
      source: "worker",
      notes: "Morning",
      edited_by: null,
      created_at: "2026-12-14T00:00:00.000Z",
      updated_at: "2026-12-14T09:00:00.000Z",
    });
  });
});
