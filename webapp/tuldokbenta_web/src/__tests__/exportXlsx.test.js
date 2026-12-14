/**
 * Feature: Client-side XLSX export via exceljs
 * Subject: utils/exportXlsx.js
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  CURRENCY_FORMAT,
  PERCENT_FORMAT,
  buildPnlReportFilename,
  buildPnlReportWorkbook,
  buildSalesReportFilename,
  buildSalesReportWorkbook,
  downloadWorkbook,
  sanitizeSlug,
} from "../utils/exportXlsx";
import { computePnlReport, PNL_BASIS } from "../utils/pnlMetrics";
import {
  lineBreakdown,
  paymentBreakdown,
  splitBy,
  summarize,
  trendSeries,
} from "../utils/reportMetrics";
import { localRangeBounds } from "../utils/dateRange";

const loadExcelJS = async () => {
  const mod = await import("exceljs");
  return mod?.Workbook
    ? mod
    : mod?.default?.Workbook
    ? mod.default
    : mod.default.default;
};

const rowValues = (row, count) =>
  Array.from({ length: count }, (_, idx) => row.getCell(idx + 1).value);

const findRowByFirstCell = (sheet, label) => {
  for (let r = 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    if (row.getCell(1).value === label) return row;
  }
  return null;
};

const sheetContainsText = (sheet, needle) => {
  for (let r = 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    for (let c = 1; c <= row.cellCount; c += 1) {
      if (String(row.getCell(c).value ?? "").includes(needle)) return true;
    }
  }
  return false;
};

describe("exportXlsx filename helpers", () => {
  it("sanitizes shop slugs and falls back to 'shop'", () => {
    expect(sanitizeSlug("Spincredible Main!")).toBe("spincredible-main");
    expect(sanitizeSlug(null)).toBe("shop");
    expect(sanitizeSlug("   ")).toBe("shop");

    expect(
      buildSalesReportFilename({
        shop: { slug: "spincredible-main" },
        from: "2026-08-01",
        to: "2026-08-31",
      })
    ).toBe("spincredible-main-sales-report-2026-08-01-to-2026-08-31.xlsx");

    expect(
      buildSalesReportFilename({
        shop: null,
        from: "2026-08-01",
        to: "2026-08-31",
      })
    ).toBe("shop-sales-report-2026-08-01-to-2026-08-31.xlsx");

    expect(
      buildPnlReportFilename({
        shop: { slug: "spincredible-main" },
        basis: PNL_BASIS.ACCRUAL,
        from: "2026-08-01",
        to: "2026-08-31",
      })
    ).toBe("spincredible-main-pnl-accrual-2026-08-01-to-2026-08-31.xlsx");
  });
});

describe("buildSalesReportWorkbook", () => {
  const from = "2026-08-01";
  const to = "2026-08-17";
  const { start, end } = localRangeBounds(from, to);

  const bookedPaid = {
    id: 1,
    invoice_number: "INV-0001",
    customer_name: "Ana",
    paid_using: "cash",
    created_at: "2026-08-10T09:00:00",
    paid_at: "2026-08-10T10:00:00",
    items: [
      { type: "service", service_name: "Wash & Dry", qty: 2, price: 150 },
      { type: "item", item_name: "Detergent Pack", qty: 1, price: 25 },
    ],
  };

  const bookedUnpaid = {
    id: 2,
    invoice_number: "INV-0002",
    customer_name: "Ben",
    paid_using: null,
    created_at: "2026-08-15T11:00:00",
    paid_at: null,
    items: [{ type: "service", service_name: "Fold", qty: 1, price: 80 }],
  };

  const carriedPaid = {
    id: 3,
    invoice_number: "INV-0000",
    customer_name: "Cara",
    paid_using: "gcash",
    created_at: "2026-07-28T09:00:00",
    paid_at: "2026-08-02T14:30:00",
    items: [{ type: "service", service_name: "Wash & Dry", qty: 1, price: 200 }],
  };

  const collected = [bookedPaid, carriedPaid];
  const booked = [bookedPaid, bookedUnpaid];
  const carriedOver = [carriedPaid];
  const collectedSplit = splitBy(collected, (s) => new Date(s.created_at) >= start);
  const bookedSplit = splitBy(booked, (s) => Boolean(s.paid_at));

  const analytics = {
    collected: {
      ...summarize(collected),
      sales: collected,
      thisRange: summarize(collectedSplit.yes),
      earlier: summarize(collectedSplit.no),
    },
    booked: {
      ...summarize(booked),
      sales: booked,
      paid: summarize(bookedSplit.yes),
      unpaid: summarize(bookedSplit.no),
    },
    outstanding: { ...summarize([bookedUnpaid]), sales: [bookedUnpaid] },
    carriedOver: {
      ...summarize(carriedOver),
      sales: carriedOver,
      paidInRange: summarize(carriedOver),
      stillOwed: summarize([]),
    },
    rangeEnd: end,
    payments: paymentBreakdown(collected),
    lines: lineBreakdown(booked),
    trend: trendSeries({ collected, booked, owedSource: [...collected, bookedUnpaid], from, to }),
  };

  it("builds 4 formatted sheets and survives a writeBuffer/load round-trip", async () => {
    const workbook = await buildSalesReportWorkbook({
      analytics,
      booked,
      carriedOver,
      from,
      to,
      shop: { id: 1, name: "Spincredible Main", slug: "spincredible-main" },
    });

    expect(workbook.worksheets.map((ws) => ws.name)).toEqual([
      "Summary",
      "Services & Items",
      "Booked Sales",
      "Carried Over Sales",
    ]);

    const summary = workbook.getWorksheet("Summary");
    expect(findRowByFirstCell(summary, "Shop Name")?.getCell(2).value).toBe(
      "Spincredible Main"
    );
    expect(findRowByFirstCell(summary, "Date Range")?.getCell(2).value).toBe(
      "2026-08-01 to 2026-08-17"
    );

    const collectedRow = findRowByFirstCell(summary, "Collected");
    expect(collectedRow?.getCell(2).value).toBe(2);
    expect(collectedRow?.getCell(3).value).toBe(525);
    expect(collectedRow?.getCell(3).numFmt).toBe(CURRENCY_FORMAT);

    expect(findRowByFirstCell(summary, "cash")?.getCell(3).value).toBe(325);
    expect(findRowByFirstCell(summary, "gcash")?.getCell(3).value).toBe(200);

    const servicesSheet = workbook.getWorksheet("Services & Items");
    expect(servicesSheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(rowValues(servicesSheet.getRow(1), 4)).toEqual([
      "Type",
      "Name",
      "Qty",
      "Revenue",
    ]);
    expect(servicesSheet.getRow(1).getCell(1).font?.bold).toBe(true);
    expect(servicesSheet.getRow(1).getCell(1).fill?.type).toBe("pattern");
    expect(servicesSheet.getRow(2).getCell(4).numFmt).toBe(CURRENCY_FORMAT);

    const bookedSheet = workbook.getWorksheet("Booked Sales");
    expect(bookedSheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(rowValues(bookedSheet.getRow(1), 8)).toEqual([
      "Invoice",
      "Customer",
      "Created At",
      "Paid At",
      "Payment Method",
      "Status",
      "Total",
      "Items Summary",
    ]);
    expect(bookedSheet.getRow(2).getCell(1).value).toBe("INV-0001");
    expect(bookedSheet.getRow(2).getCell(6).value).toBe("PAID");
    expect(bookedSheet.getRow(2).getCell(7).value).toBe(325);
    expect(bookedSheet.getRow(2).getCell(7).numFmt).toBe(CURRENCY_FORMAT);
    expect(bookedSheet.getRow(3).getCell(1).value).toBe("INV-0002");
    expect(bookedSheet.getRow(3).getCell(6).value).toBe("UNPAID");

    const carriedSheet = workbook.getWorksheet("Carried Over Sales");
    expect(carriedSheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(carriedSheet.getRow(2).getCell(1).value).toBe("INV-0000");
    expect(carriedSheet.getRow(2).getCell(7).value).toBe(200);

    // Round-trip through writeBuffer -> load
    const buffer = await workbook.xlsx.writeBuffer();
    const ExcelJS = await loadExcelJS();
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(buffer);

    expect(reloaded.worksheets.map((ws) => ws.name)).toEqual([
      "Summary",
      "Services & Items",
      "Booked Sales",
      "Carried Over Sales",
    ]);
    expect(reloaded.getWorksheet("Booked Sales").getRow(2).getCell(7).value).toBe(325);
    expect(reloaded.getWorksheet("Booked Sales").getRow(2).getCell(7).numFmt).toBe(
      CURRENCY_FORMAT
    );
  });
});

describe("buildPnlReportWorkbook", () => {
  const from = "2026-08-01";
  const to = "2026-08-17";

  const closedPaidInRange = {
    id: 1,
    invoice_number: "INV-0101",
    customer_name: "Ana",
    paid_using: "cash",
    created_at: "2026-07-29T09:00:00",
    paid_at: "2026-08-10T10:00:00",
    items: [{ type: "service", service_name: "Wash", qty: 1, price: 1000 }],
  };

  const openBookedInRange = {
    id: 2,
    invoice_number: "INV-0102",
    customer_name: "Ben",
    paid_using: null,
    created_at: "2026-08-11T11:00:00",
    paid_at: null,
    items: [{ type: "service", service_name: "Dry", qty: 1, price: 2500 }],
  };

  const expenses = [
    {
      id: 101,
      expense_date: "2026-08-10",
      category_id: 10,
      category_name: "Rent",
      amount: "600.00",
      notes: "Monthly stall rent",
      is_adjustment: false,
      source: "manual",
    },
    {
      id: 102,
      expense_date: "2026-08-11",
      category_id: 20,
      category_name: "Gas",
      amount: "500.00",
      notes: "LPG refill",
      is_adjustment: false,
      source: "csv_import",
    },
    {
      id: 103,
      expense_date: "2026-08-12",
      category_id: 20,
      category_name: "Gas",
      amount: "-200.00",
      notes: "Reversal of duplicate gas entry",
      is_adjustment: true,
      source: "payroll",
    },
  ];

  it("builds 5 sheets for Cash basis with currency/percentage formatting, negative reversals, and round-trip buffer", async () => {
    const pnl = computePnlReport({
      windowSales: [closedPaidInRange],
      openSales: [openBookedInRange],
      expenses,
      from,
      to,
      basis: PNL_BASIS.CASH,
      granularity: "daily",
    });

    const workbook = await buildPnlReportWorkbook({
      pnl,
      basis: PNL_BASIS.CASH,
      from,
      to,
      shop: { id: 1, name: "Spincredible Main", slug: "spincredible-main" },
      granularity: "daily",
      filteredSales: pnl.activeSales,
      filteredExpenses: pnl.filteredExpenses,
    });

    expect(workbook.worksheets.map((ws) => ws.name)).toEqual([
      "Executive Summary",
      "Period Trend",
      "Expenses by Category",
      "Sales Detail",
      "Expenses Detail",
    ]);

    const exec = workbook.getWorksheet("Executive Summary");
    expect(findRowByFirstCell(exec, "Shop Name")?.getCell(2).value).toBe(
      "Spincredible Main"
    );
    expect(findRowByFirstCell(exec, "Active Basis")?.getCell(2).value).toBe(
      "Basis: Cash (Collected)"
    );
    expect(findRowByFirstCell(exec, "Gross Sales")?.getCell(2).value).toBe(1000);
    expect(findRowByFirstCell(exec, "Gross Sales")?.getCell(2).numFmt).toBe(
      CURRENCY_FORMAT
    );
    expect(findRowByFirstCell(exec, "Total Expenses")?.getCell(2).value).toBe(900);
    expect(findRowByFirstCell(exec, "Net Profit / (Loss)")?.getCell(2).value).toBe(
      100
    );
    const marginRow = findRowByFirstCell(exec, "Net Margin %");
    expect(marginRow?.getCell(2).value).toBeCloseTo(0.1, 5);
    expect(marginRow?.getCell(2).numFmt).toBe(PERCENT_FORMAT);

    // Period Trend
    const trend = workbook.getWorksheet("Period Trend");
    expect(trend.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(rowValues(trend.getRow(1), 4)).toEqual([
      "Period",
      "Gross Sales",
      "Expenses",
      "Net Profit / (Loss)",
    ]);
    expect(sheetContainsText(trend, "Basis: Cash (Collected)")).toBe(true);

    // Expenses by Category
    const cat = workbook.getWorksheet("Expenses by Category");
    expect(cat.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(rowValues(cat.getRow(1), 5)).toEqual([
      "Category",
      "Count",
      "Total",
      "% of Expenses",
      "% of Gross",
    ]);
    const rentRow = findRowByFirstCell(cat, "Rent");
    expect(rentRow?.getCell(3).value).toBe(600);
    expect(rentRow?.getCell(3).numFmt).toBe(CURRENCY_FORMAT);
    expect(rentRow?.getCell(4).value).toBeCloseTo(0.667, 3);
    expect(rentRow?.getCell(4).numFmt).toBe(PERCENT_FORMAT);

    // Sales Detail
    const salesSheet = workbook.getWorksheet("Sales Detail");
    expect(salesSheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(rowValues(salesSheet.getRow(1), 7)).toEqual([
      "Invoice",
      "Customer",
      "Created At",
      "Paid At",
      "Payment Method",
      "Status",
      "Total",
    ]);
    expect(salesSheet.getRow(2).getCell(1).value).toBe("INV-0101");
    expect(salesSheet.getRow(2).getCell(7).value).toBe(1000);

    // Expenses Detail (preserves negative reversal)
    const expSheet = workbook.getWorksheet("Expenses Detail");
    expect(expSheet.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(rowValues(expSheet.getRow(1), 6)).toEqual([
      "Date",
      "Category",
      "Amount",
      "Source",
      "Adjustment",
      "Notes",
    ]);
    // Filtered expenses are sorted newest first -> 2026-08-12 reversal is row 2
    expect(expSheet.getRow(2).getCell(1).value).toBe("2026-08-12");
    expect(expSheet.getRow(2).getCell(3).value).toBe(-200);
    expect(expSheet.getRow(2).getCell(3).numFmt).toBe(CURRENCY_FORMAT);
    expect(expSheet.getRow(2).getCell(4).value).toBe("Payroll");
    expect(expSheet.getRow(2).getCell(5).value).toBe("Yes");

    // Round-trip buffer verification
    const buffer = await workbook.xlsx.writeBuffer();
    const ExcelJS = await loadExcelJS();
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(buffer);

    expect(reloaded.worksheets.map((ws) => ws.name)).toEqual([
      "Executive Summary",
      "Period Trend",
      "Expenses by Category",
      "Sales Detail",
      "Expenses Detail",
    ]);
    expect(reloaded.getWorksheet("Expenses Detail").getRow(2).getCell(3).value).toBe(
      -200
    );
  });

  it("reflects Accrual (Booked) basis and handles zero Gross Sales without NaN", async () => {
    const accrualPnl = computePnlReport({
      windowSales: [closedPaidInRange],
      openSales: [openBookedInRange],
      expenses,
      from,
      to,
      basis: PNL_BASIS.ACCRUAL,
      granularity: "monthly",
    });

    const accrualWorkbook = await buildPnlReportWorkbook({
      pnl: accrualPnl,
      basis: PNL_BASIS.ACCRUAL,
      from,
      to,
      shop: null,
      granularity: "monthly",
      filteredSales: accrualPnl.activeSales,
      filteredExpenses: accrualPnl.filteredExpenses,
    });

    const exec = accrualWorkbook.getWorksheet("Executive Summary");
    expect(findRowByFirstCell(exec, "Active Basis")?.getCell(2).value).toBe(
      "Basis: Accrual (Booked)"
    );
    expect(findRowByFirstCell(exec, "Gross Sales")?.getCell(2).value).toBe(2500);
    expect(findRowByFirstCell(exec, "Net Profit / (Loss)")?.getCell(2).value).toBe(
      1600
    );
    expect(findRowByFirstCell(exec, "Net Margin %")?.getCell(2).value).toBeCloseTo(
      0.64,
      4
    );

    const zeroGrossPnl = computePnlReport({
      windowSales: [],
      openSales: [],
      expenses: [expenses[0]],
      from,
      to,
      basis: PNL_BASIS.CASH,
    });
    const zeroWorkbook = await buildPnlReportWorkbook({
      pnl: zeroGrossPnl,
      basis: PNL_BASIS.CASH,
      from,
      to,
      granularity: "daily",
    });
    const zeroExec = zeroWorkbook.getWorksheet("Executive Summary");
    expect(findRowByFirstCell(zeroExec, "Net Margin %")?.getCell(2).value).toBe("—");
  });
});

describe("downloadWorkbook", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes the workbook buffer to a Blob and triggers an anchor download", async () => {
    const fakeWorkbook = {
      xlsx: {
        writeBuffer: vi.fn(async () => new Uint8Array([80, 75, 3, 4]).buffer),
      },
    };
    const createObjectURL = vi.fn(() => "blob:mock-xlsx");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    await downloadWorkbook(fakeWorkbook, "shop-sales-report.xlsx");

    expect(fakeWorkbook.xlsx.writeBuffer).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-xlsx");
  });
});
