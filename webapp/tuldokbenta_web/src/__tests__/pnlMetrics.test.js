/**
 * Subject: utils/pnlMetrics.js
 *
 * Tests pure P&L arithmetic: Cash vs. Accrual basis switching, negative
 * reversal expenses, zero-gross margin null handling, Daily/Weekly/Monthly/Yearly
 * trend bucketing, category breakdown percentages, and category/search filters.
 */
import { describe, it, expect } from "vitest";
import {
  BASIS_LABELS,
  PNL_BASIS,
  buildCategoryBreakdown,
  buildPnlTrend,
  computePnlReport,
  expenseBucketKey,
  filterExpenses,
  formatSignedCurrency,
  matchPnlPreset,
  pnlPresetRange,
  round2,
} from "../utils/pnlMetrics";

const makeSale = ({
  id = 1,
  created,
  paid = null,
  price = 100,
  qty = 1,
  customer_name = "Walk-in",
  paid_using = paid ? "cash" : null,
} = {}) => ({
  id,
  invoice_number: `INV-${String(id).padStart(4, "0")}`,
  customer_name,
  created_at: created,
  paid_at: paid,
  paid_using,
  items: [{ type: "service", service_name: "Wash", price, qty }],
});

const makeExpense = ({
  id = 1,
  date,
  category_id = 10,
  category_name = "Rent",
  amount = 50,
  notes = "",
  is_adjustment = false,
  source = "manual",
  deleted_at = null,
} = {}) => ({
  id,
  expense_date: date,
  category_id,
  category_name,
  amount,
  notes,
  is_adjustment,
  source,
  deleted_at,
});

describe("round2 and formatSignedCurrency", () => {
  it("rounds floating-point arithmetic cleanly to centavos", () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2("123.456")).toBe(123.46);
    expect(round2(-12.345)).toBe(-12.35);
    expect(Object.is(round2(-0), 0)).toBe(true);
  });

  it("formats negative amounts with a leading minus before the peso sign", () => {
    expect(formatSignedCurrency(150)).toBe("₱150.00");
    expect(formatSignedCurrency(-500.5)).toBe("-₱500.50");
    expect(formatSignedCurrency(0)).toBe("₱0.00");
  });
});

describe("pnlPresetRange and matchPnlPreset", () => {
  const aug17 = new Date(2026, 7, 17, 14, 0, 0); // Mon, Aug 17, 2026

  it("computes local calendar bounds for each preset", () => {
    expect(pnlPresetRange("today", aug17)).toEqual({
      from: "2026-08-17",
      to: "2026-08-17",
    });
    expect(pnlPresetRange("this_week", aug17)).toEqual({
      from: "2026-08-16",
      to: "2026-08-17",
    });
    expect(pnlPresetRange("this_month", aug17)).toEqual({
      from: "2026-08-01",
      to: "2026-08-17",
    });
    expect(pnlPresetRange("last_month", aug17)).toEqual({
      from: "2026-07-01",
      to: "2026-07-31",
    });
    expect(pnlPresetRange("this_year", aug17)).toEqual({
      from: "2026-01-01",
      to: "2026-08-17",
    });
  });

  it("matches exact ranges back to their preset and falls back to custom", () => {
    expect(matchPnlPreset("2026-08-01", "2026-08-17", aug17)).toBe("this_month");
    expect(matchPnlPreset("2026-07-01", "2026-07-31", aug17)).toBe("last_month");
    expect(matchPnlPreset("2026-08-05", "2026-08-17", aug17)).toBe("custom");
  });
});

describe("computePnlReport — Cash vs Accrual basis", () => {
  // Sale 1: Opened in July, paid in August -> Collected in Aug, NOT Booked in Aug
  const carriedInPaid = makeSale({
    id: 1,
    created: "2026-07-29T10:00:00",
    paid: "2026-08-02T11:00:00",
    price: 300,
  });
  // Sale 2: Opened and paid in August -> both Collected & Booked
  const augPaid = makeSale({
    id: 2,
    created: "2026-08-10T09:00:00",
    paid: "2026-08-10T15:00:00",
    price: 500,
  });
  // Sale 3: Opened in August, still unpaid -> Booked & Outstanding, NOT Collected
  const augUnpaid = makeSale({
    id: 3,
    created: "2026-08-12T13:00:00",
    paid: null,
    price: 400,
  });

  const expenses = [
    makeExpense({ id: 1, date: "2026-08-05", category_id: 1, category_name: "Rent", amount: 250 }),
    makeExpense({ id: 2, date: "2026-08-11", category_id: 2, category_name: "Gas", amount: 150 }),
  ];

  it("defaults to Cash (Collected) basis with Booked and Outstanding as references", () => {
    const res = computePnlReport({
      windowSales: [carriedInPaid, augPaid],
      openSales: [augUnpaid],
      expenses,
      from: "2026-08-01",
      to: "2026-08-31",
    });

    expect(res.basis).toBe(PNL_BASIS.CASH);
    expect(res.basisLabel).toBe(BASIS_LABELS.cash);
    expect(res.grossSales).toBe(800); // 300 + 500
    expect(res.collectedTotal).toBe(800);
    expect(res.bookedTotal).toBe(900); // 500 + 400
    expect(res.outstandingTotal).toBe(400);
    expect(res.totalExpenses).toBe(400);
    expect(res.netProfit).toBe(400);
    expect(res.netMarginPct).toBe(50);
  });

  it("switches cleanly to Accrual (Booked) basis", () => {
    const res = computePnlReport({
      windowSales: [carriedInPaid, augPaid],
      openSales: [augUnpaid],
      expenses,
      from: "2026-08-01",
      to: "2026-08-31",
      basis: PNL_BASIS.ACCRUAL,
    });

    expect(res.basis).toBe(PNL_BASIS.ACCRUAL);
    expect(res.basisLabel).toBe(BASIS_LABELS.accrual);
    expect(res.grossSales).toBe(900); // 500 + 400
    expect(res.collectedTotal).toBe(800);
    expect(res.totalExpenses).toBe(400);
    expect(res.netProfit).toBe(500);
    expect(res.netMarginPct).toBe(55.56);
  });

  it("returns null netMarginPct when grossSales is zero", () => {
    const res = computePnlReport({
      windowSales: [],
      openSales: [],
      expenses,
      from: "2026-08-01",
      to: "2026-08-31",
    });

    expect(res.grossSales).toBe(0);
    expect(res.totalExpenses).toBe(400);
    expect(res.netProfit).toBe(-400);
    expect(res.netMarginPct).toBeNull();
  });
});

describe("negative reversal expenses and breakdowns", () => {
  it("reduces totalExpenses when negative adjustment/reversal rows exist", () => {
    const sales = [
      makeSale({
        id: 1,
        created: "2026-08-01T10:00:00",
        paid: "2026-08-01T12:00:00",
        price: 10000,
      }),
    ];
    const expenses = [
      makeExpense({
        id: 1,
        date: "2026-08-02",
        category_id: 1,
        category_name: "Gas",
        amount: "5000.00",
        source: "csv_import",
      }),
      makeExpense({
        id: 2,
        date: "2026-08-03",
        category_id: 1,
        category_name: "Gas",
        amount: "-2500.00",
        notes: "Reversal of gas wrong amount",
        is_adjustment: true,
        source: "csv_import",
      }),
      makeExpense({
        id: 3,
        date: "2026-08-04",
        category_id: 2,
        category_name: "Electricity",
        amount: "1500.00",
        source: "manual",
      }),
      // Soft-deleted row must be ignored
      makeExpense({
        id: 4,
        date: "2026-08-04",
        category_id: 2,
        category_name: "Electricity",
        amount: "9999.00",
        deleted_at: "2026-08-05T00:00:00Z",
      }),
    ];

    const res = computePnlReport({
      windowSales: sales,
      expenses,
      from: "2026-08-01",
      to: "2026-08-10",
    });

    expect(res.expenseCount).toBe(3);
    expect(res.totalExpenses).toBe(4000); // 5000 - 2500 + 1500
    expect(res.regularExpensesTotal).toBe(6500);
    expect(res.regularExpensesCount).toBe(2);
    expect(res.adjustmentExpensesTotal).toBe(-2500);
    expect(res.adjustmentExpensesCount).toBe(1);
    expect(res.netProfit).toBe(6000);
    expect(res.netMarginPct).toBe(60);

    // Category breakdown sorted by total DESC: Gas (2500) before Electricity (1500)
    expect(res.categoryBreakdown).toEqual([
      {
        categoryId: 1,
        categoryName: "Gas",
        count: 2,
        total: 2500,
        pctOfExpenses: 62.5,
        pctOfGross: 25,
      },
      {
        categoryId: 2,
        categoryName: "Electricity",
        count: 1,
        total: 1500,
        pctOfExpenses: 37.5,
        pctOfGross: 15,
      },
    ]);
  });

  it("returns null percentages when denominator is zero", () => {
    const breakdown = buildCategoryBreakdown(
      [
        makeExpense({ id: 1, date: "2026-08-01", category_name: "Gas", amount: 500 }),
        makeExpense({
          id: 2,
          date: "2026-08-02",
          category_name: "Gas",
          amount: -500,
          is_adjustment: true,
        }),
      ],
      0,
      0
    );

    expect(breakdown).toEqual([
      {
        categoryId: 10,
        categoryName: "Gas",
        count: 2,
        total: 0,
        pctOfExpenses: null,
        pctOfGross: null,
      },
    ]);
  });
});

describe("buildPnlTrend — Daily, Weekly, Monthly, Yearly bucketing", () => {
  const s1 = makeSale({
    id: 1,
    created: "2026-08-16T09:00:00",
    paid: "2026-08-17T10:00:00",
    price: 400,
  });
  const s2 = makeSale({
    id: 2,
    created: "2026-09-02T09:00:00",
    paid: "2026-09-02T11:00:00",
    price: 600,
  });
  const e1 = makeExpense({ id: 1, date: "2026-08-17", amount: 120 });
  const e2 = makeExpense({ id: 2, date: "2026-08-19T00:00:00.000Z", amount: 80 });
  const e3 = makeExpense({ id: 3, date: "2026-09-02", amount: 250 });

  it("preserves calendar day for DATE strings and UTC midnight ISO strings", () => {
    expect(expenseBucketKey("2026-08-19", "daily")).toBe("2026-08-19");
    expect(expenseBucketKey("2026-08-19T00:00:00.000Z", "daily")).toBe("2026-08-19");
  });

  it("builds chronological daily buckets including zero-activity days", () => {
    const trend = buildPnlTrend({
      sales: [s1],
      expenses: [e1, e2],
      from: "2026-08-16",
      to: "2026-08-19",
      basis: PNL_BASIS.CASH,
      granularity: "daily",
    });

    expect(trend.map((b) => b.bucketKey)).toEqual([
      "2026-08-16",
      "2026-08-17",
      "2026-08-18",
      "2026-08-19",
    ]);
    expect(trend[0]).toMatchObject({ gross: 0, expenses: 0, net: 0 });
    expect(trend[1]).toMatchObject({ gross: 400, expenses: 120, net: 280 });
    expect(trend[2]).toMatchObject({ gross: 0, expenses: 0, net: 0 });
    expect(trend[3]).toMatchObject({ gross: 0, expenses: 80, net: -80 });
  });

  it("buckets by weekly, monthly, and yearly granularities", () => {
    const weekly = buildPnlTrend({
      sales: [s1],
      expenses: [e1, e2],
      from: "2026-08-16",
      to: "2026-08-19",
      basis: PNL_BASIS.CASH,
      granularity: "weekly",
    });
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({
      bucketKey: "2026-08-16",
      gross: 400,
      expenses: 200,
      net: 200,
    });

    const monthly = buildPnlTrend({
      sales: [s1, s2],
      expenses: [e1, e2, e3],
      from: "2026-08-01",
      to: "2026-09-30",
      basis: PNL_BASIS.CASH,
      granularity: "monthly",
    });
    expect(monthly.map((b) => b.bucketKey)).toEqual(["2026-08", "2026-09"]);
    expect(monthly[0]).toMatchObject({ gross: 400, expenses: 200, net: 200 });
    expect(monthly[1]).toMatchObject({ gross: 600, expenses: 250, net: 350 });

    const yearly = buildPnlTrend({
      sales: [s1, s2],
      expenses: [e1, e2, e3],
      from: "2026-08-01",
      to: "2026-09-30",
      basis: PNL_BASIS.CASH,
      granularity: "yearly",
    });
    expect(yearly).toHaveLength(1);
    expect(yearly[0]).toMatchObject({
      bucketKey: "2026",
      gross: 1000,
      expenses: 450,
      net: 550,
    });
  });

  it("attributes sales by created_at on Accrual basis", () => {
    const trend = buildPnlTrend({
      sales: [s1], // created Aug 16, paid Aug 17
      expenses: [e1], // Aug 17
      from: "2026-08-16",
      to: "2026-08-17",
      basis: PNL_BASIS.ACCRUAL,
      granularity: "daily",
    });

    expect(trend[0]).toMatchObject({
      bucketKey: "2026-08-16",
      gross: 400,
      expenses: 0,
      net: 400,
    });
    expect(trend[1]).toMatchObject({
      bucketKey: "2026-08-17",
      gross: 0,
      expenses: 120,
      net: -120,
    });
  });
});

describe("category and search filtering", () => {
  const sales = [
    makeSale({
      id: 1,
      created: "2026-08-05T09:00:00",
      paid: "2026-08-05T10:00:00",
      price: 1000,
      customer_name: "Maria",
    }),
    makeSale({
      id: 2,
      created: "2026-08-06T09:00:00",
      paid: "2026-08-06T10:00:00",
      price: 500,
      customer_name: "Jose",
    }),
  ];
  const expenses = [
    makeExpense({
      id: 1,
      date: "2026-08-05",
      category_id: 10,
      category_name: "Rent",
      amount: 300,
      notes: "August stall rent",
    }),
    makeExpense({
      id: 2,
      date: "2026-08-06",
      category_id: 20,
      category_name: "Electricity",
      amount: 200,
      notes: "Meralco bill",
    }),
  ];

  it("filters expenses by categoryId and q consistently across KPIs, trend, and breakdown", () => {
    const byCat = computePnlReport({
      windowSales: sales,
      expenses,
      from: "2026-08-01",
      to: "2026-08-10",
      categoryId: "20",
    });

    expect(byCat.totalExpenses).toBe(200);
    expect(byCat.netProfit).toBe(1300);
    expect(byCat.filteredExpenses).toHaveLength(1);
    expect(byCat.categoryBreakdown).toHaveLength(1);
    expect(byCat.categoryBreakdown[0].categoryName).toBe("Electricity");
    expect(byCat.trend.find((b) => b.bucketKey === "2026-08-05").expenses).toBe(0);
    expect(byCat.trend.find((b) => b.bucketKey === "2026-08-06").expenses).toBe(200);

    const byNote = computePnlReport({
      windowSales: sales,
      expenses,
      from: "2026-08-01",
      to: "2026-08-10",
      q: "meralco",
    });
    expect(byNote.totalExpenses).toBe(200);
    expect(byNote.filteredExpenses[0].id).toBe(2);
  });

  it("supports optional salesQuery alongside expense filtering", () => {
    const res = computePnlReport({
      windowSales: sales,
      expenses,
      from: "2026-08-01",
      to: "2026-08-10",
      salesQuery: "Maria",
    });

    expect(res.grossSales).toBe(1000);
    expect(res.activeSales).toHaveLength(1);
    expect(res.netProfit).toBe(500);
  });

  it("sorts filteredExpenses newest date first", () => {
    const list = filterExpenses(expenses, { from: "2026-08-01", to: "2026-08-10" });
    expect(list.map((e) => e.id)).toEqual([2, 1]);
  });
});
