import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  DEFAULT_PAY_PROFILE,
  canTransitionPayslipStatus,
  computePayslipPreview,
  formatAdjustmentRow,
  formatPayslipRow,
  round2,
  validateAdjustmentCreate,
  validatePayslipPeriodPayload,
  validatePayslipStatusUpdate,
} from "./payrollCalc.js";

describe("computePayslipPreview", () => {
  test("matches ADR-004 §4.2 fold-split example with different worker fold rates", () => {
    // 25 folds on a day with 2 on-duty workers:
    // Worker A fold_rate = 10 -> 12.5 * 10 = 125.00
    // Worker B fold_rate = 12 -> 12.5 * 12 = 150.00
    const shopDailyFolds = new Map([["2026-12-14", 25]]);
    const onDutyCountByDate = new Map([["2026-12-14", 2]]);

    const workerALogs = [
      {
        id: 1,
        work_date: "2026-12-14",
        day_fraction: 1,
        ot_hours: 2,
        fold_share_override: null,
      },
    ];
    const workerBLogs = [
      {
        id: 2,
        work_date: "2026-12-14",
        day_fraction: 1,
        ot_hours: 0,
        fold_share_override: null,
      },
    ];

    const previewA = computePayslipPreview({
      profile: { daily_rate: 500, ot_hourly_rate: 75, fold_rate: 10 },
      attendanceLogs: workerALogs,
      shopDailyFolds,
      onDutyCountByDate,
      adjustments: [],
    });

    const previewB = computePayslipPreview({
      profile: { daily_rate: 450, ot_hourly_rate: 70, fold_rate: 12 },
      attendanceLogs: workerBLogs,
      shopDailyFolds,
      onDutyCountByDate,
      adjustments: [],
    });

    assert.equal(previewA.total_folds, 12.5);
    assert.equal(previewA.fold_commission, 125);
    assert.equal(previewA.basic_pay, 500);
    assert.equal(previewA.ot_pay, 150);
    assert.equal(previewA.gross_pay, 775);
    assert.equal(previewA.net_pay, 775);
    assert.equal(previewA.daily_breakdown[0].auto_fold_share, 12.5);
    assert.equal(previewA.daily_breakdown[0].effective_fold_share, 12.5);

    assert.equal(previewB.total_folds, 12.5);
    assert.equal(previewB.fold_commission, 150);
    assert.equal(previewB.basic_pay, 450);
    assert.equal(previewB.gross_pay, 600);
  });

  test("falls back to DEFAULT_PAY_PROFILE, sorts breakdown ASC, ignores deleted items, and sums additions/deductions", () => {
    const emptyPreview = computePayslipPreview({
      profile: null,
      attendanceLogs: [{ id: 1, work_date: "2026-12-10", day_fraction: 1, ot_hours: 1 }],
      shopDailyFolds: {},
      onDutyCountByDate: {},
    });
    assert.equal(emptyPreview.daily_rate_snapshot, DEFAULT_PAY_PROFILE.daily_rate);
    assert.equal(emptyPreview.ot_hourly_rate_snapshot, DEFAULT_PAY_PROFILE.ot_hourly_rate);
    assert.equal(emptyPreview.fold_rate_snapshot, DEFAULT_PAY_PROFILE.fold_rate);
    assert.equal(emptyPreview.net_pay, 0);

    const preview = computePayslipPreview({
      profile: { daily_rate: 500, ot_hourly_rate: 80, fold_rate: 10 },
      attendanceLogs: [
        {
          id: 12,
          work_date: "2026-12-12",
          day_fraction: "0.50",
          ot_hours: "0.00",
          fold_share_override: "4.00",
        },
        {
          id: 10,
          work_date: "2026-12-10",
          day_fraction: "1.00",
          ot_hours: "1.50",
          fold_share_override: null,
        },
        {
          id: 11,
          work_date: "2026-12-11",
          day_fraction: "1.00",
          ot_hours: "0.00",
          deleted_at: "2026-12-11T12:00:00Z",
        },
      ],
      shopDailyFolds: { "2026-12-10": 20, "2026-12-12": 30 },
      onDutyCountByDate: { "2026-12-10": 2, "2026-12-12": 2 },
      adjustments: [
        { id: 1, type: "bonus", amount: "200.00" },
        { id: 2, type: "cash_advance", amount: "300.00" },
        { id: 3, type: "shortage", amount: "50.50" },
        { id: 4, type: "other_deduction", amount: "25.00" },
        { id: 5, type: "bonus", amount: "999.00", deleted_at: "2026-12-12T00:00:00Z" },
      ],
    });

    assert.equal(preview.daily_breakdown.length, 2);
    assert.deepEqual(
      preview.daily_breakdown.map((d) => d.work_date),
      ["2026-12-10", "2026-12-12"]
    );
    // Dec 10: 1*500=500, 1.5*80=120, (20/2)*10=100 => 720
    // Dec 12: 0.5*500=250, 0, override 4*10=40 => 290
    assert.equal(preview.total_days, 1.5);
    assert.equal(preview.basic_pay, 750);
    assert.equal(preview.total_ot_hours, 1.5);
    assert.equal(preview.ot_pay, 120);
    assert.equal(preview.total_folds, 14);
    assert.equal(preview.fold_commission, 140);
    assert.equal(preview.gross_pay, 1010);
    assert.equal(preview.total_additions, 200);
    assert.equal(preview.total_deductions, 375.5);
    assert.equal(preview.net_pay, 834.5);
  });

  test("property: conservation of totals across arbitrary attendance, rates, and adjustments", () => {
    fc.assert(
      fc.property(
        fc.record({
          daily_rate: fc.double({ min: 0, max: 2000, noNaN: true, noDefaultInfinity: true }),
          ot_hourly_rate: fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
          fold_rate: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
        }),
        fc.array(
          fc.record({
            id: fc.integer({ min: 1, max: 10000 }),
            dayOffset: fc.integer({ min: 0, max: 30 }),
            day_fraction: fc.constantFrom(0, 0.5, 1),
            ot_hours: fc.double({ min: 0, max: 12, noNaN: true, noDefaultInfinity: true }),
            shop_folds: fc.integer({ min: 0, max: 200 }),
            on_duty: fc.integer({ min: 0, max: 10 }),
            override: fc.option(
              fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
              { nil: null }
            ),
          }),
          { minLength: 0, maxLength: 15 }
        ),
        fc.array(
          fc.record({
            id: fc.integer({ min: 1, max: 10000 }),
            type: fc.constantFrom("cash_advance", "shortage", "bonus", "other_deduction"),
            amount: fc.double({ min: 0.01, max: 5000, noNaN: true, noDefaultInfinity: true }),
          }),
          { minLength: 0, maxLength: 10 }
        ),
        (profile, logSpecs, adjustments) => {
          const shopDailyFolds = new Map();
          const onDutyCountByDate = new Map();
          const attendanceLogs = logSpecs.map((spec, idx) => {
            const work_date = `2026-12-${String(spec.dayOffset + 1).padStart(2, "0")}`;
            shopDailyFolds.set(work_date, spec.shop_folds);
            onDutyCountByDate.set(work_date, spec.on_duty);
            return {
              id: idx + 1,
              work_date,
              day_fraction: spec.day_fraction,
              ot_hours: round2(spec.ot_hours),
              fold_share_override: spec.override === null ? null : round2(spec.override),
            };
          });

          const res = computePayslipPreview({
            profile,
            attendanceLogs,
            shopDailyFolds,
            onDutyCountByDate,
            adjustments,
          });

          assert.equal(
            res.gross_pay,
            round2(res.basic_pay + res.ot_pay + res.fold_commission)
          );
          assert.equal(
            res.net_pay,
            round2(res.gross_pay + res.total_additions - res.total_deductions)
          );

          for (let i = 1; i < res.daily_breakdown.length; i += 1) {
            assert.ok(
              res.daily_breakdown[i - 1].work_date <= res.daily_breakdown[i].work_date
            );
          }

          for (const day of res.daily_breakdown) {
            assert.equal(
              day.day_total,
              round2(day.basic_pay + day.ot_pay + day.fold_commission)
            );
          }
        }
      ),
      { numRuns: 150 }
    );
  });

  test("computePayslipPreview splits remaining fold pool after another worker override", () => {
    const res = computePayslipPreview({
      profile: { daily_rate: 500, ot_hourly_rate: 62.5, fold_rate: 5 },
      attendanceLogs: [
        {
          id: 2,
          work_date: "2026-12-01",
          day_fraction: 1,
          ot_hours: 0,
          fold_share_override: null,
          commission_overrides: {},
        },
      ],
      commissionTypes: [
        {
          id: 1,
          code: "fold",
          name: "Fold",
          unit_label: "fold",
          default_rate: 5,
          split_mode: "even_on_duty",
          calc_mode: "per_unit_rate",
          is_active: true,
        },
      ],
      shopDailyCommissions: new Map([["2026-12-01", new Map([["fold", 20]])]]),
      eligibleOnDutyByDateByCode: new Map([["2026-12-01", new Map([["fold", 3]])]]),
      eligibleDayFractionByDateByCode: new Map([["2026-12-01", new Map([["fold", 3]])]]),
      overriddenUnitsByDateByCode: new Map([["2026-12-01", new Map([["fold", 4]])]]),
      nonOverriddenOnDutyByDateByCode: new Map([["2026-12-01", new Map([["fold", 2]])]]),
      nonOverriddenDayFractionByDateByCode: new Map([["2026-12-01", new Map([["fold", 2]])]]),
    });

    assert.equal(res.total_folds, 8);
    assert.equal(res.fold_commission, 40);
    assert.equal(res.daily_breakdown[0].effective_fold_share, 8);
  });
});

describe("payrollCalc validators & formatters", () => {
  test("validateAdjustmentCreate enforces types, positive amount, and cash_advance-only post_to_expenses", () => {
    const valid = validateAdjustmentCreate({
      user_id: 5,
      adjustment_date: "2026-12-14",
      type: "cash_advance",
      amount: "1500.5",
      notes: "  Mid-week CA  ",
      post_to_expenses: true,
    });
    assert.deepEqual(valid, {
      user_id: 5,
      adjustment_date: "2026-12-14",
      type: "cash_advance",
      amount: 1500.5,
      notes: "Mid-week CA",
      post_to_expenses: true,
    });

    assert.throws(
      () =>
        validateAdjustmentCreate({
          user_id: 5,
          adjustment_date: "2026-12-14",
          type: "bonus",
          amount: 500,
          post_to_expenses: true,
        }),
      { status: 400 }
    );

    assert.throws(
      () =>
        validateAdjustmentCreate({
          user_id: 5,
          adjustment_date: "2026-12-14",
          type: "shortage",
          amount: 0,
        }),
      { status: 400 }
    );

    assert.throws(
      () =>
        validateAdjustmentCreate({
          user_id: 5,
          adjustment_date: "2026-02-30",
          type: "shortage",
          amount: 100,
        }),
      { status: 400 }
    );

    assert.throws(
      () =>
        validateAdjustmentCreate({
          user_id: 5,
          adjustment_date: "2026-12-14",
          type: "unknown",
          amount: 100,
        }),
      { status: 400 }
    );
  });

  test("validatePayslipPeriodPayload validates dates, uniqueness of adjustment_ids, and allow_overlap", () => {
    const valid = validatePayslipPeriodPayload({
      user_id: 7,
      period_start: "2026-12-01",
      period_end: "2026-12-15",
      adjustment_ids: [1, 2],
      allow_overlap: true,
      notes: "  First half  ",
    });
    assert.deepEqual(valid, {
      user_id: 7,
      period_start: "2026-12-01",
      period_end: "2026-12-15",
      adjustment_ids: [1, 2],
      has_adjustment_ids: true,
      allow_overlap: true,
      notes: "First half",
    });

    assert.throws(
      () =>
        validatePayslipPeriodPayload({
          user_id: 7,
          period_start: "2026-12-15",
          period_end: "2026-12-01",
        }),
      { status: 400 }
    );

    assert.throws(
      () =>
        validatePayslipPeriodPayload({
          user_id: 7,
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          adjustment_ids: [3, 3],
        }),
      { status: 400 }
    );

    assert.throws(
      () =>
        validatePayslipPeriodPayload({
          user_id: 7,
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          allow_overlap: "yes",
        }),
      { status: 400 }
    );
  });

  test("validatePayslipStatusUpdate & canTransitionPayslipStatus enforce allowed lifecycle", () => {
    assert.deepEqual(
      validatePayslipStatusUpdate({
        status: "paid",
        post_to_expenses: true,
        paid_date: "2026-12-16",
      }),
      {
        status: "paid",
        post_to_expenses: true,
        paid_date: "2026-12-16",
      }
    );

    assert.throws(
      () => validatePayslipStatusUpdate({ status: "draft" }),
      { status: 400 }
    );
    assert.throws(
      () => validatePayslipStatusUpdate({ status: "paid", paid_date: "2026-02-30" }),
      { status: 400 }
    );

    assert.equal(canTransitionPayslipStatus("draft", "finalized"), true);
    assert.equal(canTransitionPayslipStatus("draft", "paid"), true);
    assert.equal(canTransitionPayslipStatus("finalized", "paid"), true);
    assert.equal(canTransitionPayslipStatus("finalized", "finalized"), false);
    assert.equal(canTransitionPayslipStatus("paid", "finalized"), false);
    assert.equal(canTransitionPayslipStatus("paid", "paid"), false);
  });

  test("formatAdjustmentRow & formatPayslipRow convert numeric fields cleanly", () => {
    const adj = formatAdjustmentRow({
      id: "10",
      shop_id: "2",
      user_id: "5",
      username: "ana",
      full_name: "Ana",
      adjustment_date: "2026-12-14",
      type: "cash_advance",
      amount: "1500.00",
      notes: null,
      payslip_id: null,
      payslip_status: null,
      linked_expense_id: "44",
      created_by: "1",
      created_at: "2026-12-14 08:00:00",
    });
    assert.equal(adj.id, 10);
    assert.equal(adj.amount, 1500);
    assert.equal(adj.linked_expense_id, 44);
    assert.equal(adj.created_at, "2026-12-14T08:00:00.000Z");

    const slip = formatPayslipRow({
      id: "21",
      shop_id: "2",
      shop_name: "Main",
      user_id: "5",
      username: "ana",
      full_name: "Ana",
      period_start: "2026-12-01",
      period_end: "2026-12-15",
      status: "paid",
      daily_rate_snapshot: "500.00",
      ot_hourly_rate_snapshot: "75.00",
      fold_rate_snapshot: "10.00",
      total_days: "10.50",
      basic_pay: "5250.00",
      total_ot_hours: "4.00",
      ot_pay: "300.00",
      total_folds: "55.50",
      fold_commission: "555.00",
      gross_pay: "6105.00",
      total_additions: "200.00",
      total_deductions: "1000.00",
      net_pay: "5305.00",
      daily_breakdown: JSON.stringify([{ work_date: "2026-12-01", day_total: 500 }]),
      linked_expense_id: "99",
      paid_at: "2026-12-16 00:00:00",
      notes: "Biweekly",
      created_by: "1",
      created_at: "2026-12-15 10:00:00",
      updated_at: "2026-12-16 00:00:00",
    });

    assert.equal(slip.id, 21);
    assert.equal(slip.net_pay, 5305);
    assert.equal(slip.linked_expense_id, 99);
    assert.equal(slip.daily_breakdown.length, 1);
    assert.equal(slip.paid_at, "2026-12-16T00:00:00.000Z");
  });
});
