/**
 * Feature: Consolidated Gross–Expense–Net P&L page (/financial-report)
 * Subject: pages/FinancialReport.jsx, components/shared/navItems.js
 */
import React from "react";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import FinancialReport from "../pages/FinancialReport";

const mockExportPnlReportXlsx = vi.hoisted(() =>
  vi.fn(async () => "shop-pnl-cash.xlsx")
);
vi.mock("../utils/exportXlsx", () => ({
  exportPnlReportXlsx: mockExportPnlReportXlsx,
}));
import { ROLES, accessForPath } from "../components/shared/navItems";
import { PERMISSIONS } from "../utils/permissions";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";
import { todayISODate, shiftDay } from "../utils/dateRange";

const today = todayISODate();
const monthStart = `${today.slice(0, 7)}-01`;

describe("FinancialReport route guard & permissions", () => {
  it("guards /financial-report with MANAGERS and PERMISSIONS.REPORTS_PNL", () => {
    expect(accessForPath("/financial-report")).toEqual({
      roles: [ROLES.MANAGER, ROLES.SUPER_ADMIN],
      permission: PERMISSIONS.REPORTS_PNL,
    });
  });
});

describe("FinancialReport page", () => {
  const closedPaidInRange = {
    id: 1,
    invoice_number: "INV-0101",
    customer_name: "Ana",
    paid_using: "cash",
    // Opened earlier (if today is the 1st, still counts in Cash Collected;
    // use today for paid_at and shiftDay(monthStart, -2) for created_at so
    // Cash vs Accrual differ regardless of day of month).
    created_at: `${shiftDay(monthStart, -2)}T09:00:00`,
    paid_at: `${today}T10:00:00`,
    items: [{ type: "service", service_name: "Wash", qty: 1, price: 1000 }],
  };

  const openBookedInRange = {
    id: 2,
    invoice_number: "INV-0102",
    customer_name: "Ben",
    paid_using: null,
    created_at: `${today}T11:00:00`,
    paid_at: null,
    items: [{ type: "service", service_name: "Dry", qty: 1, price: 2500 }],
  };

  const sampleCategories = [
    { id: 10, code: "rent", name: "Rent", is_active: true },
    { id: 20, code: "gas", name: "Gas", is_active: true },
  ];

  const sampleExpenses = [
    {
      id: 101,
      expense_date: today,
      category_id: 10,
      category_name: "Rent",
      amount: "600.00",
      notes: "Monthly stall rent",
      is_adjustment: false,
      source: "manual",
    },
    {
      id: 102,
      expense_date: today,
      category_id: 20,
      category_name: "Gas",
      amount: "500.00",
      notes: "LPG refill",
      is_adjustment: false,
      source: "csv_import",
    },
    {
      id: 103,
      expense_date: today,
      category_id: 20,
      category_name: "Gas",
      amount: "-200.00",
      notes: "Reversal of duplicate gas entry",
      is_adjustment: true,
      source: "payroll",
    },
  ];

  let requestedUrls;

  beforeEach(() => {
    mockExportPnlReportXlsx.mockReset();
    mockExportPnlReportXlsx.mockResolvedValue("shop-pnl-cash.xlsx");
    requestedUrls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const href = String(url);
        requestedUrls.push(href);
        if (href.includes("/closed-sales?")) {
          return { ok: true, json: async () => [closedPaidInRange] };
        }
        if (href.includes("/open-sales")) {
          return { ok: true, json: async () => [openBookedInRange] };
        }
        if (href.includes("/expense-categories")) {
          return { ok: true, json: async () => ({ categories: sampleCategories }) };
        }
        if (href.includes("/expenses")) {
          return { ok: true, json: async () => ({ expenses: sampleExpenses }) };
        }
        if (href.includes("/payment-methods")) {
          return { ok: true, json: async () => [{ code: "cash", label: "Cash" }] };
        }
        return { ok: true, json: async () => [] };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const kpiCard = (label) =>
    screen.getByText(label).closest("div").parentElement.parentElement;

  it("renders Cash (Collected) basis by default with explicit basis label, 4 KPIs, and category breakdown", async () => {
    renderWithQuery(<FinancialReport />);

    await screen.findByText("Gross Sales");

    // Basis label explicitly displayed
    expect(screen.getByTestId("active-basis-badge")).toHaveTextContent(
      "Basis: Cash (Collected)"
    );
    expect(screen.getByRole("button", { name: "Cash (Collected)" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // Cash Gross = ₱1,000.00; Total Expenses = 600 + 500 - 200 = ₱900.00; Net = ₱100.00; Margin = 10.0%
    const grossCard = kpiCard("Gross Sales");
    expect(within(grossCard).getByText("₱1000.00")).toBeInTheDocument();

    const expensesCard = kpiCard("Total Expenses");
    expect(within(expensesCard).getByText("₱900.00")).toBeInTheDocument();
    expect(within(expensesCard).getByText("3 entries")).toBeInTheDocument();

    const netCard = kpiCard("Net Profit / (Loss)");
    expect(within(netCard).getByText("₱100.00")).toBeInTheDocument();

    const marginCard = kpiCard("Net Margin %");
    expect(within(marginCard).getByText("10.0%")).toBeInTheDocument();

    // Category breakdown table: Rent (600, 66.7% of exp, 60.0% of gross) & Gas (300, 33.3%, 30.0%)
    const breakdownTable = screen.getByRole("table");
    expect(within(breakdownTable).getByText("Rent")).toBeInTheDocument();
    expect(within(breakdownTable).getByText("Gas")).toBeInTheDocument();
    expect(within(breakdownTable).getByText("66.7%")).toBeInTheDocument();
    expect(within(breakdownTable).getByText("33.3%")).toBeInTheDocument();
  });

  it("switches to Accrual (Booked) basis and updates Gross Sales, Net Profit, and Margin", async () => {
    renderWithQuery(<FinancialReport />);
    await screen.findByText("Gross Sales");

    fireEvent.click(screen.getByRole("button", { name: "Accrual (Booked)" }));

    expect(screen.getByTestId("active-basis-badge")).toHaveTextContent(
      "Basis: Accrual (Booked)"
    );
    expect(screen.getByRole("button", { name: "Accrual (Booked)" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // Accrual Gross = ₱2,500.00 (openBookedInRange); Expenses = ₱900.00; Net = ₱1,600.00; Margin = 64.0%
    expect(within(kpiCard("Gross Sales")).getAllByText("₱2500.00")[0]).toBeInTheDocument();
    expect(within(kpiCard("Net Profit / (Loss)")).getByText("₱1600.00")).toBeInTheDocument();
    expect(within(kpiCard("Net Margin %")).getByText("64.0%")).toBeInTheDocument();
  });

  it("shows red loss styling and em-dash margin when Gross Sales = 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const href = String(url);
        if (href.includes("/expense-categories")) {
          return { ok: true, json: async () => ({ categories: sampleCategories }) };
        }
        if (href.includes("/expenses")) {
          return { ok: true, json: async () => ({ expenses: [sampleExpenses[0]] }) };
        }
        return { ok: true, json: async () => [] };
      })
    );

    renderWithQuery(<FinancialReport />);
    await screen.findByText("Net Profit / (Loss)");

    const netValue = within(kpiCard("Net Profit / (Loss)")).getByText("-₱600.00");
    expect(netValue.className).toMatch(/text-red-700/);
    expect(within(kpiCard("Net Margin %")).getByText("—")).toBeInTheDocument();
  });

  it("filters expenses by category and search query consistently", async () => {
    renderWithQuery(<FinancialReport />);
    await screen.findByText("Gross Sales");

    fireEvent.change(screen.getByLabelText("Expense Category"), {
      target: { value: "10" },
    });

    expect(within(kpiCard("Total Expenses")).getAllByText("₱600.00")[0]).toBeInTheDocument();
    expect(within(kpiCard("Net Profit / (Loss)")).getByText("₱400.00")).toBeInTheDocument();

    // Reset and search by notes
    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search expenses" }), {
      target: { value: "duplicate" },
    });

    expect(within(kpiCard("Total Expenses")).getAllByText("-₱200.00")[0]).toBeInTheDocument();
    expect(within(kpiCard("Net Profit / (Loss)")).getByText("₱1200.00")).toBeInTheDocument();
  });

  it("expands collapsible Sales and Expenses detail sections with source & adjustment badges", async () => {
    renderWithQuery(<FinancialReport />);
    await screen.findByText("Gross Sales");

    // Expand Sales in Period
    const salesToggle = screen.getByRole("button", { name: /Sales in Period/i });
    expect(salesToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(salesToggle);
    expect(salesToggle).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("INV-0101")).toBeInTheDocument();

    // Expand Expenses in Period
    const expensesToggle = screen.getByRole("button", { name: /Expenses in Period/i });
    expect(expensesToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expensesToggle);
    expect(expensesToggle).toHaveAttribute("aria-expanded", "true");

    expect(screen.getByText("Monthly stall rent")).toBeInTheDocument();
    expect(screen.getByText("Manual")).toBeInTheDocument();
    expect(screen.getByText("CSV Import")).toBeInTheDocument();
    expect(screen.getByText("Payroll")).toBeInTheDocument();
    expect(screen.getByText("Adjustment")).toBeInTheDocument();
  });

  it("switches chart granularity tabs", async () => {
    renderWithQuery(<FinancialReport />);
    await screen.findByText(/Gross vs\. Expenses vs\. Net \(daily\)/i);

    fireEvent.click(screen.getByRole("tab", { name: "Monthly" }));
    expect(
      screen.getByText(/Gross vs\. Expenses vs\. Net \(monthly\)/i)
    ).toBeInTheDocument();
  });

  it("surfaces fetch errors via role=alert instead of zeroes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        json: async () => ({ message: "Database unavailable" }),
      }))
    );

    renderWithQuery(<FinancialReport />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("Database unavailable");
    expect(screen.queryByText("Gross Sales")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Export XLSX/i })).toBeDisabled();
  });

  it("exports the active P&L dataset via Export XLSX button and shows loading/error feedback", async () => {
    let resolveExport;
    mockExportPnlReportXlsx.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveExport = resolve;
        })
    );

    renderWithQuery(<FinancialReport />);
    await screen.findByText("Gross Sales");

    // Switch to Accrual and Monthly so we verify active basis & granularity pass through
    fireEvent.click(screen.getByRole("button", { name: "Accrual (Booked)" }));
    fireEvent.click(screen.getByRole("tab", { name: "Monthly" }));

    const exportBtn = screen.getByRole("button", { name: /Export XLSX/i });
    expect(exportBtn).toBeEnabled();
    fireEvent.click(exportBtn);

    expect(
      screen.getByRole("button", { name: /Exporting…/i })
    ).toBeDisabled();
    expect(mockExportPnlReportXlsx).toHaveBeenCalledTimes(1);
    expect(mockExportPnlReportXlsx).toHaveBeenCalledWith(
      expect.objectContaining({
        basis: "accrual",
        from: monthStart,
        to: today,
        granularity: "monthly",
        filteredSales: [openBookedInRange],
        filteredExpenses: expect.arrayContaining([
          expect.objectContaining({ id: 101 }),
          expect.objectContaining({ id: 102 }),
          expect.objectContaining({ id: 103 }),
        ]),
        pnl: expect.objectContaining({
          basis: "accrual",
          grossSales: 2500,
          totalExpenses: 900,
          netProfit: 1600,
        }),
      })
    );

    resolveExport("shop-pnl-accrual.xlsx");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Export XLSX/i })).toBeEnabled()
    );

    mockExportPnlReportXlsx.mockRejectedValueOnce(new Error("XLSX write failed"));
    fireEvent.click(screen.getByRole("button", { name: /Export XLSX/i }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("XLSX write failed")
    );
  });
});
