import { describe, it, expect, vi, afterEach } from "vitest";
import {
  buildPayslipHalfLetterDocument,
  buildPayslipThermalDocument,
  printPayslipHalfLetter,
  printPayslipThermal,
} from "../utils/printPayslip";
import { buildPayslipEscPos } from "../utils/buildPayslipEscPos";
import { FEED_CUT, INIT } from "../utils/escposCommands";

const SAMPLE_PAYSLIP = {
  id: 10,
  shop_id: 1,
  shop_name: "Spincredible Bagumbayan",
  user_id: 7,
  username: "lisa",
  full_name: "Lisa <Test>",
  period_start: "2026-12-13",
  period_end: "2026-12-28",
  status: "paid",
  daily_rate_snapshot: 500,
  ot_hourly_rate_snapshot: 62.5,
  fold_rate_snapshot: 5,
  commission_rates_snapshot: [
    {
      code: "fold",
      name: "Fold",
      unit_label: "fold",
      calc_mode: "per_unit_rate",
      rate: 5,
      is_enabled: true,
    },
    {
      code: "item_sales",
      name: "Item Sales",
      unit_label: "item",
      calc_mode: "fixed_amount",
      rate: 0,
      is_enabled: true,
    },
  ],
  commission_summary: [
    {
      code: "fold",
      name: "Fold",
      unit_label: "fold",
      calc_mode: "per_unit_rate",
      total_units: 41,
      rate: 5,
      total_amount: 205,
      split_mode: "auto",
    },
    {
      code: "item_sales",
      name: "Item Sales",
      unit_label: "item",
      calc_mode: "fixed_amount",
      total_units: 0,
      rate: 0,
      total_amount: 0,
      split_mode: "auto",
    },
  ],
  total_days: 4,
  basic_pay: 2000,
  total_ot_hours: 0,
  ot_pay: 0,
  total_folds: 41,
  fold_commission: 205,
  total_commission: 205,
  gross_pay: 2205,
  total_additions: 0,
  total_deductions: 60,
  net_pay: 2145,
  paid_at: "2026-12-29T00:00:00.000Z",
  notes: "Check <note> & sign",
  daily_breakdown: [
    {
      attendance_id: 1,
      work_date: "2026-12-13",
      day_fraction: 1,
      ot_hours: 0,
      basic_pay: 500,
      ot_pay: 0,
      day_commission_total: 55,
      day_total: 555,
      commissions: [
        {
          code: "fold",
          name: "Fold",
          calc_mode: "per_unit_rate",
          shop_day_units: 22,
          eligible_count: 2,
          effective_units: 11,
          amount: 55,
          split_mode: "auto",
          override: null,
        },
      ],
    },
  ],
};

const SAMPLE_ADJUSTMENTS = [
  {
    id: 91,
    adjustment_date: "2026-12-20",
    type: "cash_advance",
    amount: 60,
    notes: "Snacks <CA>",
  },
];

const SHOP_58 = {
  id: 1,
  name: "Spincredible Bagumbayan",
  address_line: "123 Main St",
  contact_number: "0917-000-0000",
  receipt_paper_width_mm: 58,
};

const SHOP_80 = {
  ...SHOP_58,
  receipt_paper_width_mm: 80,
};

const decodeLatin1 = (bytes) =>
  Array.from(bytes)
    .map((b) => String.fromCharCode(b))
    .join("");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("printPayslip HTML builders", () => {
  it("builds thermal payslip HTML for 58mm and 80mm paper, toggles daily breakdown, and escapes HTML", () => {
    const html58 = buildPayslipThermalDocument(
      SAMPLE_PAYSLIP,
      SAMPLE_ADJUSTMENTS,
      SHOP_58
    );
    expect(html58).toContain("size: 58mm auto;");
    expect(html58).toContain("width: 58mm;");
    expect(html58).toContain("PAYSLIP");
    expect(html58).toContain("Spincredible Bagumbayan");
    expect(html58).toContain("Lisa &lt;Test&gt;");
    expect(html58).not.toContain("Lisa <Test>");
    expect(html58).toContain("Fold");
    expect(html58).toContain("₱205.00");
    expect(html58).toContain("Snacks &lt;CA&gt;");
    expect(html58).toContain("₱2145.00");
    expect(html58).toContain("DAILY BREAKDOWN (1d)");
    expect(html58).toContain("2026-12-13");
    expect(html58).toContain("Check &lt;note&gt; &amp; sign");
    expect(html58).toContain("Print Thermal Payslip");

    const html80NoBreakdown = buildPayslipThermalDocument(
      SAMPLE_PAYSLIP,
      SAMPLE_ADJUSTMENTS,
      SHOP_80,
      { printButton: false, includeDailyBreakdown: false }
    );
    expect(html80NoBreakdown).toContain("size: 80mm auto;");
    expect(html80NoBreakdown).not.toContain("DAILY BREAKDOWN");
    expect(html80NoBreakdown).not.toContain("Print Thermal Payslip");
  });

  it("builds half-letter landscape payslip HTML with signature lines, toggles daily breakdown, and escapes HTML", () => {
    const html = buildPayslipHalfLetterDocument(
      SAMPLE_PAYSLIP,
      SAMPLE_ADJUSTMENTS,
      SHOP_58
    );
    expect(html).toContain("size: 8.5in 5.5in;");
    expect(html).toContain("Lisa &lt;Test&gt;");
    expect(html).not.toContain("Lisa <Test>");
    expect(html).toContain("Earnings &amp; Commissions");
    expect(html).toContain("Adjustments &amp; Net Pay");
    expect(html).toContain("₱205.00");
    expect(html).toContain("Snacks &lt;CA&gt;");
    expect(html).toContain("₱2145.00");
    expect(html).toContain("Daily Breakdown (1 day)");
    expect(html).toContain("2026-12-13");
    expect(html).toContain("Prepared by");
    expect(html).toContain("Received by: Lisa &lt;Test&gt;");

    const noBreakdown = buildPayslipHalfLetterDocument(
      SAMPLE_PAYSLIP,
      SAMPLE_ADJUSTMENTS,
      SHOP_58,
      { printButton: false, includeDailyBreakdown: false }
    );
    expect(noBreakdown).not.toContain("Daily Breakdown");
    expect(noBreakdown).not.toContain("Print Payslip");
  });

  it("opens popup windows safely and warns without throwing when blocked", () => {
    const doc = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
    const openSpy = vi.fn(() => ({ document: doc }));
    vi.stubGlobal("open", openSpy);

    printPayslipThermal(SAMPLE_PAYSLIP, SAMPLE_ADJUSTMENTS, SHOP_58);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(doc.write).toHaveBeenCalledWith(expect.stringContaining("size: 58mm auto;"));

    printPayslipHalfLetter(SAMPLE_PAYSLIP, SAMPLE_ADJUSTMENTS, SHOP_58);
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(doc.write).toHaveBeenCalledWith(expect.stringContaining("size: 8.5in 5.5in;"));

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    openSpy.mockReturnValueOnce(null);
    expect(() => printPayslipHalfLetter(SAMPLE_PAYSLIP)).not.toThrow();
    expect(warnSpy).toHaveBeenCalled();
  });
});

describe("buildPayslipEscPos", () => {
  it("starts with INIT, ends with FEED_CUT, avoids `?` for peso/operators, and respects paper width & breakdown flag", () => {
    const bytes58 = buildPayslipEscPos(SAMPLE_PAYSLIP, SAMPLE_ADJUSTMENTS, SHOP_58);
    expect(Array.from(bytes58.slice(0, INIT.length))).toEqual(INIT);
    expect(Array.from(bytes58.slice(-FEED_CUT.length))).toEqual(FEED_CUT);

    const text58 = decodeLatin1(bytes58);
    expect(text58).toContain("PAYSLIP");
    expect(text58).toContain("Spincredible Bagumbayan");
    expect(text58).toContain("Payslip #10");
    expect(text58).toContain("Paid");
    expect(text58).toContain("PHP 2145.00");
    expect(text58).toContain("DAILY BREAKDOWN (1d)");
    expect(text58).not.toContain("?");

    const bytes80NoBreakdown = buildPayslipEscPos(
      SAMPLE_PAYSLIP,
      SAMPLE_ADJUSTMENTS,
      SHOP_80,
      { includeDailyBreakdown: false }
    );
    const text80 = decodeLatin1(bytes80NoBreakdown);
    expect(text80).toContain("-".repeat(48));
    expect(text80).not.toContain("DAILY BREAKDOWN");
  });
});
