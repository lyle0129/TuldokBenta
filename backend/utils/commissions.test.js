import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  buildDailyCommissionPools,
  computeDailyCommissionSplits,
  computeSaleCommissions,
  resolveEffectiveWorkerRates,
  round2,
  slugifyCommissionCode,
  validateCommissionOverrides,
  validateCommissionTypeCreate,
  validateCommissionTypeUpdate,
  validateServiceCommissions,
  validateWorkerCommissionRates,
} from "./commissions.js";

describe("commission validators and slugifier", () => {
  test("slugifyCommissionCode normalizes names to snake_case", () => {
    assert.equal(slugifyCommissionCode("Dry Clean / Press!"), "dry_clean_press");
    assert.equal(slugifyCommissionCode("  Fold  "), "fold");
    assert.equal(slugifyCommissionCode("Pickup & Delivery 2"), "pickup_delivery_2");
  });

  test("validateCommissionTypeCreate accepts valid payloads and derives code", () => {
    const parsed = validateCommissionTypeCreate({
      name: "Pressing / Ironing",
      unit_label: "pc",
      default_rate: 12.5,
      split_mode: "proportional_day_fraction",
    });
    assert.deepEqual(parsed, {
      code: "pressing_ironing",
      name: "Pressing / Ironing",
      unit_label: "pc",
      default_rate: 12.5,
      split_mode: "proportional_day_fraction",
      is_active: true,
    });
  });

  test("validateCommissionTypeCreate rejects invalid split_mode and negative rate", () => {
    assert.throws(
      () => validateCommissionTypeCreate({ name: "X", split_mode: "bogus" }),
      /split_mode/
    );
    assert.throws(
      () => validateCommissionTypeCreate({ name: "X", default_rate: -1 }),
      /default_rate/
    );
    assert.throws(
      () => validateCommissionTypeCreate({ name: "X", code: "BAD CODE" }),
      /code/
    );
  });

  test("validateCommissionTypeUpdate validates partial updates", () => {
    assert.deepEqual(validateCommissionTypeUpdate({ is_active: false }), {
      is_active: false,
    });
    assert.throws(() => validateCommissionTypeUpdate({}), /No valid/);
  });

  test("validateServiceCommissions validates enabled and disabled entries", () => {
    const res = validateServiceCommissions([
      { commission_type_id: 1, units_per_qty: 2, is_enabled: true },
      { commission_type_id: 2, units_per_qty: 0, is_enabled: false },
    ]);
    assert.equal(res.ok, true);
    assert.deepEqual(res.value, [
      { commission_type_id: 1, units_per_qty: 2, is_enabled: true },
      { commission_type_id: 2, units_per_qty: 1, is_enabled: false },
    ]);

    const bad = validateServiceCommissions([
      { commission_type_id: 1, units_per_qty: 0, is_enabled: true },
    ]);
    assert.equal(bad.ok, false);
  });

  test("validateWorkerCommissionRates supports null rate to inherit default", () => {
    const res = validateWorkerCommissionRates([
      { commission_type_id: 1, rate: null, is_enabled: true },
      { commission_type_id: 2, rate: 15.755, is_enabled: false },
    ]);
    assert.equal(res.ok, true);
    assert.deepEqual(res.value, [
      { commission_type_id: 1, rate: null, is_enabled: true },
      { commission_type_id: 2, rate: 15.76, is_enabled: false },
    ]);
  });

  test("validateCommissionOverrides omits empty/null and rounds numbers", () => {
    assert.deepEqual(
      validateCommissionOverrides({ fold: "8.5", pressing: "", delivery: null }),
      { fold: 8.5 }
    );
    assert.throws(
      () => validateCommissionOverrides({ fold: -3 }),
      /commission_overrides\.fold/
    );
  });
});

describe("commission calculation engine", () => {
  const TYPES = [
    { id: 1, code: "fold", name: "Fold", unit_label: "fold", default_rate: 5, split_mode: "even_on_duty", is_active: true },
    { id: 2, code: "pressing", name: "Pressing", unit_label: "pc", default_rate: 10, split_mode: "proportional_day_fraction", is_active: true },
    { id: 3, code: "delivery", name: "Delivery", unit_label: "trip", default_rate: 25, split_mode: "manual", is_active: true },
    { id: 4, code: "paused", name: "Paused", unit_label: "unit", default_rate: 99, split_mode: "even_on_duty", is_active: false },
  ];

  test("computeSaleCommissions uses snapshot first, legacy fold_count second, catalog fallback third, and ignores manual/inactive", () => {
    const serviceMap = new Map([
      ["Full Service", new Map([["fold", 1], ["pressing", 2]])],
      ["Press Only", new Map([["pressing", 3]])],
    ]);

    const sales = [
      {
        work_date: "2026-12-01",
        items: [
          // No snapshot -> falls back to catalog (fold: 1*2=2, pressing: 2*2=4)
          { type: "service", service_name: "Full Service", qty: 2 },
          // Zero fold_count snapshot -> falls back to catalog (fold: 1*1=1, pressing: 2*1=2)
          { type: "service", service_name: "Full Service", qty: 1, fold_count: 0 },
          // Explicit snapshot overrides catalog (pressing: 5*1=5)
          { type: "service", service_name: "Press Only", qty: 1, commissions: { pressing: 5 } },
          // Non-service line ignored
          { type: "item", item_name: "Ariel", qty: 10 },
        ],
      },
    ];

    const byDate = computeSaleCommissions(sales, serviceMap, TYPES);
    const day = byDate.get("2026-12-01");
    assert.equal(day.get("fold"), 3);
    assert.equal(day.get("pressing"), 11);
    assert.equal(day.has("delivery"), false);
    assert.equal(day.has("paused"), false);
  });

  test("resolveEffectiveWorkerRates inherits default_rate when custom rate is null and respects is_enabled", () => {
    const resolved = resolveEffectiveWorkerRates(TYPES, [
      { commission_type_id: 1, rate: 7, is_enabled: true },
      { commission_type_id: 2, rate: null, is_enabled: false },
    ]);

    assert.equal(resolved.length, 3); // paused excluded
    assert.equal(resolved[0].rate, 7);
    assert.equal(resolved[0].is_enabled, true);
    assert.equal(resolved[1].rate, 10); // inherited default
    assert.equal(resolved[1].is_enabled, false);
    assert.equal(resolved[2].rate, 25); // inherited default
    assert.equal(resolved[2].is_enabled, true);
  });

  test("computeDailyCommissionSplits handles even, proportional, manual override, and disabled worker", () => {
    const activeTypes = TYPES.filter((t) => t.is_active);
    const workerRates = new Map([
      ["fold", { rate: 7, is_enabled: true }],
      ["pressing", { rate: 10, is_enabled: true }],
      ["delivery", { rate: 25, is_enabled: true }],
    ]);

    const split = computeDailyCommissionSplits({
      activeTypes,
      shopDayUnitsByCode: new Map([["fold", 10], ["pressing", 15]]),
      eligibleOnDutyByCode: new Map([["fold", 2], ["pressing", 2]]),
      eligibleDayFractionSumByCode: new Map([["pressing", 1.5]]),
      dayFraction: 0.5,
      workerRatesByCode: workerRates,
      overrides: { delivery: 2 },
    });

    const fold = split.commissions.find((c) => c.code === "fold");
    const pressing = split.commissions.find((c) => c.code === "pressing");
    const delivery = split.commissions.find((c) => c.code === "delivery");

    assert.equal(fold.auto_share, 5); // 10 / 2
    assert.equal(fold.amount, 35); // 5 * 7
    assert.equal(pressing.auto_share, 5); // 15 * 0.5 / 1.5
    assert.equal(pressing.amount, 50); // 5 * 10
    assert.equal(delivery.auto_share, 0);
    assert.equal(delivery.effective_units, 2);
    assert.equal(delivery.amount, 50); // 2 * 25
    assert.equal(split.total_commission, 135);
    assert.equal(split.fold.effective_fold_share, 5);
  });

  test("computeSaleCommissions and computeDailyCommissionSplits handle fixed_amount item_sales and exclude freebies", () => {
    const typesWithItems = [
      ...TYPES.filter((t) => t.is_active),
      {
        id: 5,
        code: "item_sales",
        name: "Item Sales",
        unit_label: "₱",
        default_rate: 1,
        split_mode: "even_on_duty",
        calc_mode: "fixed_amount",
        is_active: true,
      },
    ];
    const itemMap = new Map([
      ["[Detergent] Ariel", 2.5],
      ["[Fabcon] Downy", 3],
    ]);

    const sales = [
      {
        work_date: "2026-12-01",
        items: [
          // Paid item with snapshot override: 4 * 2 = 8
          { type: "item", item_name: "[Detergent] Ariel", qty: 2, price: 25, commission_amount: 4 },
          // Paid item without snapshot -> live catalog fallback: 3 * 3 = 9
          { type: "item", item_name: "[Fabcon] Downy", qty: 3, price: 20 },
          // Freebie at ₱0 -> EXCLUDED!
          { type: "item", item_name: "[Detergent] Ariel", qty: 5, price: 0, commission_amount: 4 },
          // Tagged freebie even if price > 0 -> EXCLUDED!
          { type: "item", item_name: "[Fabcon] Downy", qty: 2, price: 20, is_freebie: true, commission_amount: 3 },
        ],
      },
    ];

    const byDate = computeSaleCommissions(sales, new Map(), typesWithItems, itemMap);
    assert.equal(byDate.get("2026-12-01").get("item_sales"), 17);

    const evenSplit = computeDailyCommissionSplits({
      activeTypes: typesWithItems,
      shopDayUnitsByCode: byDate.get("2026-12-01"),
      eligibleOnDutyByCode: new Map([["item_sales", 2]]),
      dayFraction: 1,
      workerRatesByCode: new Map([["item_sales", { rate: 1, is_enabled: true }]]),
    });
    const itemEntry = evenSplit.commissions.find((c) => c.code === "item_sales");
    assert.equal(itemEntry.calc_mode, "fixed_amount");
    assert.equal(itemEntry.auto_share, 8.5);
    assert.equal(itemEntry.amount, 8.5);

    const disabledSplit = computeDailyCommissionSplits({
      activeTypes: typesWithItems,
      shopDayUnitsByCode: byDate.get("2026-12-01"),
      eligibleOnDutyByCode: new Map([["item_sales", 1]]),
      dayFraction: 1,
      workerRatesByCode: new Map([["item_sales", { rate: 1, is_enabled: false }]]),
    });
    const disabledEntry = disabledSplit.commissions.find((c) => c.code === "item_sales");
    assert.equal(disabledEntry.auto_share, 0);
    assert.equal(disabledEntry.amount, 0);

    const overrideSplit = computeDailyCommissionSplits({
      activeTypes: typesWithItems,
      shopDayUnitsByCode: byDate.get("2026-12-01"),
      eligibleOnDutyByCode: new Map([["item_sales", 2]]),
      dayFraction: 1,
      workerRatesByCode: new Map([["item_sales", { rate: 1, is_enabled: true }]]),
      overrides: { item_sales: 12 },
    });
    const overrideEntry = overrideSplit.commissions.find((c) => c.code === "item_sales");
    assert.equal(overrideEntry.effective_units, 12);
    assert.equal(overrideEntry.amount, 12);
  });

  test("remainder pooling splits remaining units across non-overridden workers", () => {
    const foldType = [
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
    ];

    const runScenario = (logs, types, totalUnits, code = "fold") => {
      const pools = buildDailyCommissionPools(logs, types);
      const key = "2026-12-01";
      return logs.map((row) => {
        const res = computeDailyCommissionSplits({
          activeTypes: types,
          shopDayUnitsByCode: new Map([[code, totalUnits]]),
          eligibleOnDutyByCode: pools.eligibleOnDutyByKeyCode.get(key),
          eligibleDayFractionSumByCode: pools.eligibleFractionByKeyCode.get(key),
          overriddenUnitsByCode: pools.overriddenUnitsByKeyCode.get(key),
          nonOverriddenOnDutyByCode: pools.nonOverriddenOnDutyByKeyCode.get(key),
          nonOverriddenDayFractionSumByCode:
            pools.nonOverriddenFractionByKeyCode.get(key),
          dayFraction: row.day_fraction,
          overrides: row.commission_overrides,
          legacyFoldOverride: row.fold_share_override,
        });
        return res.commissions.find((c) => c.code === code);
      });
    };

    // 2 workers, 20 folds, A override 12 -> A=12, B=8
    const twoWorkers = runScenario(
      [
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: { fold: 12 } },
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: {} },
      ],
      foldType,
      20
    );
    assert.equal(twoWorkers[0].effective_units, 12);
    assert.equal(twoWorkers[0].auto_share, 10);
    assert.equal(twoWorkers[1].effective_units, 8);
    assert.equal(twoWorkers[1].auto_share, 8);

    // 3 workers, 20 folds, A override 4 -> A=4, B=8, C=8
    const threeWorkers = runScenario(
      [
        { work_date: "2026-12-01", day_fraction: 1, fold_share_override: 4, commission_overrides: {} },
        { work_date: "2026-12-01", day_fraction: 1, fold_share_override: null, commission_overrides: {} },
        { work_date: "2026-12-01", day_fraction: 1, fold_share_override: null, commission_overrides: {} },
      ],
      foldType,
      20
    );
    assert.deepEqual(
      threeWorkers.map((c) => c.effective_units),
      [4, 8, 8]
    );

    // 3 workers, 20 folds, A override 0 -> A=0, B=10, C=10
    const zeroOverride = runScenario(
      [
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: { fold: 0 } },
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: {} },
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: {} },
      ],
      foldType,
      20
    );
    assert.deepEqual(
      zeroOverride.map((c) => c.effective_units),
      [0, 10, 10]
    );

    // Proportional day_fraction: 3 workers (1.0, 1.0, 0.5), 20 folds, A(1.0) override 5 -> A=5, B=10, C=5
    const propTypes = [
      { ...foldType[0], split_mode: "proportional_day_fraction" },
    ];
    const propWorkers = runScenario(
      [
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: { fold: 5 } },
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: {} },
        { work_date: "2026-12-01", day_fraction: 0.5, commission_overrides: {} },
      ],
      propTypes,
      20
    );
    assert.deepEqual(
      propWorkers.map((c) => c.effective_units),
      [5, 10, 5]
    );

    // Over-allocation clamp: 2 workers, 20 folds, A override 25 -> A=25, B=0
    const clamped = runScenario(
      [
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: { fold: 25 } },
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: {} },
      ],
      foldType,
      20
    );
    assert.deepEqual(
      clamped.map((c) => c.effective_units),
      [25, 0]
    );

    // Fixed-amount item_sales: P100 across 3 workers, A override 20 -> 20, 40, 40
    const itemTypes = [
      {
        id: 2,
        code: "item_sales",
        name: "Item Sales",
        unit_label: "₱",
        default_rate: 1,
        split_mode: "even_on_duty",
        calc_mode: "fixed_amount",
        is_active: true,
      },
    ];
    const itemSplit = runScenario(
      [
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: { item_sales: 20 } },
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: {} },
        { work_date: "2026-12-01", day_fraction: 1, commission_overrides: {} },
      ],
      itemTypes,
      100,
      "item_sales"
    );
    assert.deepEqual(
      itemSplit.map((c) => c.amount),
      [20, 40, 40]
    );
  });

  test("property: remainder pooling conserves shop pool when overrides <= total", () => {
    const foldType = [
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
    ];

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 300 }),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }), {
          minLength: 1,
          maxLength: 5,
        }),
        (total, overriddenCount, autoCount, weights) => {
          const overrideBudget = total;
          let used = 0;
          const logs = [];
          for (let i = 0; i < overriddenCount; i += 1) {
            const remainingBudget = Math.max(0, overrideBudget - used);
            const raw = round2(remainingBudget * weights[i % weights.length]);
            const val = Math.min(remainingBudget, raw);
            used = round2(used + val);
            logs.push({
              work_date: "2026-12-01",
              day_fraction: 1,
              commission_overrides: { fold: val },
            });
          }
          for (let i = 0; i < autoCount; i += 1) {
            logs.push({
              work_date: "2026-12-01",
              day_fraction: 1,
              commission_overrides: {},
            });
          }

          const pools = buildDailyCommissionPools(logs, foldType);
          const key = "2026-12-01";
          const shares = logs.map((row) =>
            computeDailyCommissionSplits({
              activeTypes: foldType,
              shopDayUnitsByCode: new Map([["fold", total]]),
              eligibleOnDutyByCode: pools.eligibleOnDutyByKeyCode.get(key),
              eligibleDayFractionSumByCode: pools.eligibleFractionByKeyCode.get(key),
              overriddenUnitsByCode: pools.overriddenUnitsByKeyCode.get(key),
              nonOverriddenOnDutyByCode: pools.nonOverriddenOnDutyByKeyCode.get(key),
              nonOverriddenDayFractionSumByCode:
                pools.nonOverriddenFractionByKeyCode.get(key),
              dayFraction: row.day_fraction,
              overrides: row.commission_overrides,
            }).commissions[0].effective_units
          );

          for (const s of shares) {
            assert.ok(s >= 0);
          }
          const sum = shares.reduce((acc, s) => acc + s, 0);
          assert.ok(Math.abs(sum - total) <= 0.02 * autoCount + 1e-6);
        }
      ),
      { numRuns: 100 }
    );
  });
});
