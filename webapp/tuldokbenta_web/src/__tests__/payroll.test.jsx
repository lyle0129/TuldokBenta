import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderWithQuery, createTestQueryClient } from "./utils/renderWithQuery.jsx";
import { clearSession, setActiveShopId, setSession } from "../utils/session";
import { queryKeys } from "../queryClient";
import Payroll from "../pages/Payroll";
import MyPayslips from "../pages/MyPayslips";

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
});

const SAMPLE_WORKERS = [
  {
    user_id: 10,
    username: "ana",
    full_name: "Ana Santos",
    role: "worker",
    is_active: true,
    manager_id: null,
    has_profile: true,
    daily_rate: 550,
    ot_hourly_rate: 85,
    fold_rate: 12,
    standard_shift_hours: 8,
    half_day_threshold_hours: 4,
  },
  {
    user_id: 11,
    username: "ben",
    full_name: "Ben Cruz",
    role: "worker",
    is_active: true,
    manager_id: null,
    has_profile: true,
    daily_rate: 500,
    ot_hourly_rate: 75,
    fold_rate: 10,
    standard_shift_hours: 8,
    half_day_threshold_hours: 4,
  },
];

beforeEach(() => {
  localStorage.clear();
  clearSession();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
  localStorage.clear();
  document.body.style.overflow = "";
});

describe("Payroll workspace (PayslipsPanel & AdjustmentsPanel)", () => {
  it("supports preview with overlap gating, no-fold banner, 2-gives CA selection, draft creation, mark paid with Post to Expenses, print, and draft delete", async () => {
    const previewPayloads = [];
    const createPayloads = [];
    const statusPayloads = [];
    const deletePayloads = [];

    const existingPayslips = [
      {
        id: 201,
        shop_id: 1,
        shop_name: "Spincredible",
        user_id: 10,
        username: "ana",
        full_name: "Ana Santos",
        period_start: "2026-12-01",
        period_end: "2026-12-07",
        status: "draft",
        daily_rate_snapshot: 550,
        ot_hourly_rate_snapshot: 85,
        fold_rate_snapshot: 12,
        total_days: 5,
        basic_pay: 2750,
        total_ot_hours: 2,
        ot_pay: 170,
        total_folds: 25,
        fold_commission: 300,
        gross_pay: 3220,
        total_additions: 0,
        total_deductions: 500,
        net_pay: 2720,
        daily_breakdown: [
          {
            attendance_id: 1,
            work_date: "2026-12-01",
            day_fraction: 1,
            ot_hours: 2,
            shop_day_folds: 50,
            on_duty_count: 2,
            auto_fold_share: 25,
            fold_share_override: null,
            effective_fold_share: 25,
            basic_pay: 550,
            ot_pay: 170,
            fold_commission: 300,
            day_total: 1020,
          },
        ],
        linked_expense_id: null,
        paid_at: null,
        notes: "Week 1 draft",
      },
      {
        id: 202,
        shop_id: 1,
        shop_name: "Spincredible",
        user_id: 11,
        username: "ben",
        full_name: "Ben Cruz",
        period_start: "2026-12-01",
        period_end: "2026-12-07",
        status: "draft",
        daily_rate_snapshot: 500,
        ot_hourly_rate_snapshot: 75,
        fold_rate_snapshot: 10,
        total_days: 1,
        basic_pay: 500,
        total_ot_hours: 0,
        ot_pay: 0,
        total_folds: 0,
        fold_commission: 0,
        gross_pay: 500,
        total_additions: 0,
        total_deductions: 700,
        net_pay: -200,
        daily_breakdown: [],
        linked_expense_id: null,
        paid_at: null,
        notes: null,
      },
    ];

    const previewResponse = {
      worker: SAMPLE_WORKERS[0],
      period_start: "2026-12-08",
      period_end: "2026-12-14",
      daily_rate_snapshot: 550,
      ot_hourly_rate_snapshot: 85,
      fold_rate_snapshot: 12,
      total_days: 2,
      basic_pay: 1100,
      total_ot_hours: 1,
      ot_pay: 85,
      total_folds: 10,
      fold_commission: 120,
      gross_pay: 1305,
      total_additions: 200,
      total_deductions: 1000,
      net_pay: 505,
      daily_breakdown: [
        {
          attendance_id: 10,
          work_date: "2026-12-08",
          day_fraction: 1,
          ot_hours: 1,
          shop_day_folds: 20,
          on_duty_count: 2,
          auto_fold_share: 10,
          fold_share_override: null,
          effective_fold_share: 10,
          basic_pay: 550,
          ot_pay: 85,
          fold_commission: 120,
          day_total: 755,
        },
        {
          attendance_id: 11,
          work_date: "2026-12-09",
          day_fraction: 1,
          ot_hours: 0,
          shop_day_folds: 0,
          on_duty_count: 1,
          auto_fold_share: 0,
          fold_share_override: null,
          effective_fold_share: 0,
          basic_pay: 550,
          ot_pay: 0,
          fold_commission: 0,
          day_total: 550,
        },
      ],
      has_fold_services: false,
      available_adjustments: [
        {
          id: 51,
          shop_id: 1,
          user_id: 10,
          adjustment_date: "2026-12-09",
          type: "cash_advance",
          amount: 500,
          notes: "CA Give 1 of 2",
          payslip_id: null,
          linked_expense_id: 901,
        },
        {
          id: 52,
          shop_id: 1,
          user_id: 10,
          adjustment_date: "2026-12-10",
          type: "cash_advance",
          amount: 500,
          notes: "CA Give 2 of 2",
          payslip_id: null,
          linked_expense_id: null,
        },
        {
          id: 53,
          shop_id: 1,
          user_id: 10,
          adjustment_date: "2026-12-11",
          type: "bonus",
          amount: 200,
          notes: "Weekend bonus",
          payslip_id: null,
          linked_expense_id: null,
        },
      ],
      selected_adjustment_ids: [51, 52, 53],
      overlap_warnings: [
        {
          id: 199,
          period_start: "2026-12-01",
          period_end: "2026-12-09",
          status: "finalized",
          net_pay: 3000,
        },
      ],
    };

    const fetchMock = vi.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || "GET").toUpperCase();

      if (u.endsWith("/payroll/profiles") && method === "GET") {
        return Promise.resolve(jsonResponse(200, SAMPLE_WORKERS));
      }
      if (u.includes("/payroll/payslips/preview") && method === "POST") {
        const body = JSON.parse(options.body);
        previewPayloads.push(body);
        return Promise.resolve(jsonResponse(200, previewResponse));
      }
      if (u.match(/\/payroll\/payslips\/201\/status$/) && method === "PATCH") {
        const body = JSON.parse(options.body);
        statusPayloads.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            payslip: {
              ...existingPayslips[0],
              status: body.status,
              linked_expense_id: body.post_to_expenses ? 888 : null,
              paid_at: "2026-12-15T00:00:00.000Z",
            },
            linked_expense: body.post_to_expenses
              ? { id: 888, amount: 2720, category_name: "Salary" }
              : null,
          })
        );
      }
      if (u.match(/\/payroll\/payslips\/201$/) && method === "GET") {
        return Promise.resolve(
          jsonResponse(200, {
            payslip: existingPayslips[0],
            adjustments: [
              {
                id: 41,
                adjustment_date: "2026-12-03",
                type: "cash_advance",
                amount: 500,
                notes: "Mid-week CA",
                payslip_id: 201,
                linked_expense_id: null,
              },
            ],
          })
        );
      }
      if (u.match(/\/payroll\/payslips\/202$/) && method === "DELETE") {
        const body = options.body ? JSON.parse(options.body) : {};
        deletePayloads.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            deleted: true,
            id: 202,
            detached_adjustment_ids: [42],
            payslip: existingPayslips[1],
          })
        );
      }
      if (u.includes("/payroll/payslips") && method === "GET") {
        return Promise.resolve(jsonResponse(200, { payslips: existingPayslips }));
      }
      if (u.endsWith("/payroll/payslips") && method === "POST") {
        const body = JSON.parse(options.body);
        createPayloads.push(body);
        return Promise.resolve(
          jsonResponse(201, {
            payslip: {
              ...existingPayslips[0],
              id: 203,
              period_start: body.period_start,
              period_end: body.period_end,
              net_pay: 1005,
            },
            adjustments: [],
            overlap_warnings: previewResponse.overlap_warnings,
          })
        );
      }
      return Promise.resolve(jsonResponse(404, { message: "Not found" }));
    });

    vi.stubGlobal("fetch", fetchMock);
    const popupDoc = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
    const openSpy = vi.fn(() => ({ document: popupDoc }));
    vi.stubGlobal("open", openSpy);

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    renderWithQuery(<Payroll />, { client });

    // 1. Existing payslips appear
    expect(await screen.findByText("#201")).toBeInTheDocument();
    expect(screen.getByText("#202")).toBeInTheDocument();

    // 2. Open New Payslip modal and preview
    fireEvent.click(screen.getByRole("button", { name: "New Payslip" }));
    const createDialog = screen.getByRole("dialog", {
      name: "New Payslip Preview & Draft",
    });

    fireEvent.change(within(createDialog).getByLabelText("Worker"), {
      target: { value: "10" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Period Start"), {
      target: { value: "2026-12-08" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Period End"), {
      target: { value: "2026-12-14" },
    });

    const createDraftBtn = within(createDialog).getByRole("button", {
      name: "Create Draft Payslip",
    });
    expect(createDraftBtn).toBeDisabled();

    fireEvent.click(
      within(createDialog).getByRole("button", { name: "Preview Payslip" })
    );

    await waitFor(() => expect(previewPayloads).toHaveLength(1));
    expect(previewPayloads[0]).toEqual({
      user_id: 10,
      period_start: "2026-12-08",
      period_end: "2026-12-14",
    });

    // !has_fold_services banner shown
    expect(
      within(createDialog).getByText(
        /No services have commissions configured yet/
      )
    ).toBeInTheDocument();

    // Daily Breakdown table has readable dark-mode text color and totals footer row
    const breakdownTable = within(createDialog).getByRole("table");
    const tbody = breakdownTable.querySelector("tbody");
    const tfoot = breakdownTable.querySelector("tfoot");
    expect(tbody).toHaveClass("dark:text-gray-100");
    expect(tfoot).not.toBeNull();
    expect(within(tfoot).getByText("Total")).toBeInTheDocument();
    expect(within(tfoot).getByText("10 folds")).toBeInTheDocument();

    // Overlap warning banner shown & Create Draft stays disabled until checkbox checked
    expect(
      within(createDialog).getByText(/Overlapping finalized\/paid payslip period/)
    ).toBeInTheDocument();
    expect(createDraftBtn).toBeDisabled();

    // 3. "2 gives" CA selection: uncheck CA Give 2 of 2 (₱500) -> Net Pay jumps from ₱505.00 to ₱1005.00
    expect(within(createDialog).getByTestId("preview-net-pay")).toHaveTextContent(
      "₱505.00"
    );
    fireEvent.click(within(createDialog).getByLabelText(/CA Give 2 of 2/));
    expect(within(createDialog).getByTestId("preview-net-pay")).toHaveTextContent(
      "₱1005.00"
    );

    // Still disabled until allow_overlap checkbox is checked
    expect(createDraftBtn).toBeDisabled();
    fireEvent.click(
      within(createDialog).getByLabelText(
        "Create anyway (allow overlapping period)"
      )
    );
    expect(createDraftBtn).toBeEnabled();

    fireEvent.change(within(createDialog).getByLabelText("Notes (optional)"), {
      target: { value: "2 gives first installment" },
    });
    fireEvent.click(createDraftBtn);

    await waitFor(() => expect(createPayloads).toHaveLength(1));
    expect(createPayloads[0]).toEqual({
      user_id: 10,
      period_start: "2026-12-08",
      period_end: "2026-12-14",
      adjustment_ids: [51, 53],
      allow_overlap: true,
      notes: "2 gives first installment",
    });

    // 4. View / Print modal
    fireEvent.click(
      screen.getByRole("button", { name: "View payslip #201 for Ana Santos" })
    );
    const viewDialog = await screen.findByRole("dialog", {
      name: /Payslip #201/,
    });
    expect(await within(viewDialog).findByText("Mid-week CA")).toBeInTheDocument();
    expect(within(viewDialog).getByText("2026-12-01")).toBeInTheDocument();
    fireEvent.click(
      within(viewDialog).getByRole("button", { name: "Print Payslip" })
    );
    const printModal = screen.getByRole("dialog", { name: "Print Payslip" });
    expect(
      within(printModal).getByRole("button", { name: "Print on Thermal Paper" })
    ).toBeInTheDocument();
    expect(
      within(printModal).getByRole("button", {
        name: "Print on Half Letter Paper",
      })
    ).toBeInTheDocument();

    fireEvent.click(
      within(printModal).getByRole("button", {
        name: "Print on Half Letter Paper",
      })
    );
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(popupDoc.write).toHaveBeenCalledWith(
      expect.stringContaining("size: 8.5in 5.5in;")
    );

    // Re-open Print Payslip options and verify Thermal Paper path works
    fireEvent.click(
      within(viewDialog).getByRole("button", { name: "Print Payslip" })
    );
    const printModal2 = screen.getByRole("dialog", { name: "Print Payslip" });
    fireEvent.click(
      within(printModal2).getByRole("button", {
        name: "Print on Thermal Paper",
      })
    );
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(popupDoc.write).toHaveBeenLastCalledWith(
      expect.stringContaining("size: 58mm auto;")
    );
    fireEvent.click(within(viewDialog).getAllByRole("button", { name: "Close" })[1]);

    // 5. Net pay <= 0 disables Post Net Pay to Expenses checkbox
    fireEvent.click(
      screen.getByRole("button", { name: "Mark payslip #202 paid" })
    );
    const negDialog = screen.getByRole("dialog", { name: "Mark Payslip Paid" });
    expect(
      within(negDialog).getByText("Unavailable when Net Pay is ₱0.00 or less.")
    ).toBeInTheDocument();
    expect(
      within(negDialog).getByRole("checkbox", {
        name: /Post Net Pay to Expenses/,
      })
    ).toBeDisabled();
    fireEvent.click(within(negDialog).getByRole("button", { name: "Cancel" }));

    // 6. Mark Paid with Post Net Pay to Expenses (Salary) checked -> invalidates expenses & expenseCategories
    fireEvent.click(
      screen.getByRole("button", { name: "Mark payslip #201 paid" })
    );
    const payDialog = screen.getByRole("dialog", { name: "Mark Payslip Paid" });
    fireEvent.change(
      within(payDialog).getByLabelText("Paid Date (optional)"),
      { target: { value: "2026-12-15" } }
    );
    fireEvent.click(
      within(payDialog).getByLabelText(/Post Net Pay to Expenses \(Salary\)/)
    );
    fireEvent.click(
      within(payDialog).getByRole("button", { name: "Confirm Mark Paid" })
    );

    await waitFor(() => expect(statusPayloads).toHaveLength(1));
    expect(statusPayloads[0]).toEqual({
      status: "paid",
      post_to_expenses: true,
      paid_date: "2026-12-15",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.expenses(1),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.expenseCategories(1),
    });

    // 7. Delete Draft payslip with optional reason
    fireEvent.click(
      screen.getByRole("button", { name: "Delete draft payslip #202" })
    );
    const delDialog = screen.getByRole("dialog", { name: "Delete Draft Payslip" });
    expect(
      within(delDialog).getByText(
        /will automatically return to the unsettled pool/
      )
    ).toBeInTheDocument();
    fireEvent.change(within(delDialog).getByLabelText("Reason (optional)"), {
      target: { value: "Wrong dates" },
    });
    fireEvent.click(
      within(delDialog).getByRole("button", { name: "Delete Draft" })
    );

    await waitFor(() => expect(deletePayloads).toHaveLength(1));
    expect(deletePayloads[0]).toEqual({ reason: "Wrong dates" });
  });

  it("logs cash_advance with Post Cash Advance to Expenses (Salary) and deletes unsettled adjustments", async () => {
    const createAdjPayloads = [];
    const deleteAdjPayloads = [];

    const sampleAdjustments = [
      {
        id: 301,
        shop_id: 1,
        user_id: 10,
        username: "ana",
        full_name: "Ana Santos",
        adjustment_date: "2026-12-12",
        type: "cash_advance",
        amount: 1000,
        notes: "Give 1",
        payslip_id: null,
        payslip_status: null,
        linked_expense_id: 700,
      },
      {
        id: 302,
        shop_id: 1,
        user_id: 11,
        username: "ben",
        full_name: "Ben Cruz",
        adjustment_date: "2026-12-05",
        type: "shortage",
        amount: 150,
        notes: "Drawer short",
        payslip_id: 201,
        payslip_status: "paid",
        linked_expense_id: null,
      },
    ];

    const fetchMock = vi.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || "GET").toUpperCase();

      if (u.endsWith("/payroll/profiles") && method === "GET") {
        return Promise.resolve(jsonResponse(200, SAMPLE_WORKERS));
      }
      if (u.includes("/payroll/payslips") && method === "GET") {
        return Promise.resolve(jsonResponse(200, { payslips: [] }));
      }
      if (u.includes("/payroll/adjustments") && method === "GET") {
        return Promise.resolve(
          jsonResponse(200, { adjustments: sampleAdjustments })
        );
      }
      if (u.endsWith("/payroll/adjustments") && method === "POST") {
        const body = JSON.parse(options.body);
        createAdjPayloads.push(body);
        return Promise.resolve(
          jsonResponse(201, {
            adjustment: {
              id: 303,
              shop_id: 1,
              ...body,
              username: "ana",
              full_name: "Ana Santos",
              payslip_id: null,
              linked_expense_id: body.post_to_expenses ? 701 : null,
            },
            linked_expense: body.post_to_expenses
              ? { id: 701, amount: body.amount, category_name: "Salary" }
              : null,
          })
        );
      }
      if (u.match(/\/payroll\/adjustments\/301$/) && method === "DELETE") {
        const body = options.body ? JSON.parse(options.body) : {};
        deleteAdjPayloads.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            deleted: true,
            id: 301,
            adjustment: sampleAdjustments[0],
          })
        );
      }
      return Promise.resolve(jsonResponse(404, { message: "Not found" }));
    });

    vi.stubGlobal("fetch", fetchMock);
    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    renderWithQuery(<Payroll />, { client });

    fireEvent.click(screen.getByRole("tab", { name: "Adjustments & CA" }));

    expect(await screen.findByText("Give 1")).toBeInTheDocument();
    expect(screen.getByText("Unsettled", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("Attached to Payslip #201")).toBeInTheDocument();
    expect(screen.getByText("Posted to Expenses")).toBeInTheDocument();

    // Settled adjustment has no delete button
    expect(
      screen.queryByRole("button", { name: /Delete adjustment 302/ })
    ).toBeNull();

    // Open Log Adjustment / CA modal
    fireEvent.click(screen.getByRole("button", { name: "Log Adjustment / CA" }));
    const dialog = screen.getByRole("dialog", {
      name: "Log Adjustment / Cash Advance",
    });

    // Post-to-Expenses checkbox disappears for shortage, reappears for cash_advance
    fireEvent.change(within(dialog).getByLabelText("Type"), {
      target: { value: "shortage" },
    });
    expect(
      within(dialog).queryByLabelText(/Post Cash Advance to Expenses/)
    ).toBeNull();

    fireEvent.change(within(dialog).getByLabelText("Type"), {
      target: { value: "cash_advance" },
    });
    const postCheckbox = within(dialog).getByLabelText(
      /Post Cash Advance to Expenses \(Salary\)/
    );
    expect(postCheckbox).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("Worker"), {
      target: { value: "10" },
    });
    fireEvent.change(within(dialog).getByLabelText("Adjustment Date"), {
      target: { value: "2026-12-14" },
    });
    fireEvent.change(within(dialog).getByLabelText("Amount (₱)"), {
      target: { value: "1500" },
    });
    fireEvent.change(within(dialog).getByLabelText("Notes (optional)"), {
      target: { value: "Emergency CA" },
    });
    fireEvent.click(postCheckbox);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save Adjustment" })
    );

    await waitFor(() => expect(createAdjPayloads).toHaveLength(1));
    expect(createAdjPayloads[0]).toEqual({
      user_id: 10,
      adjustment_date: "2026-12-14",
      type: "cash_advance",
      amount: 1500,
      notes: "Emergency CA",
      post_to_expenses: true,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.expenses(1),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.expenseCategories(1),
    });

    // Delete unsettled adjustment 301
    fireEvent.click(
      screen.getByRole("button", { name: "Delete adjustment 301 for Ana Santos" })
    );
    const delDialog = screen.getByRole("dialog", {
      name: "Delete Unsettled Adjustment",
    });
    fireEvent.change(within(delDialog).getByLabelText("Reason (optional)"), {
      target: { value: "Entered twice" },
    });
    fireEvent.click(within(delDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteAdjPayloads).toHaveLength(1));
    expect(deleteAdjPayloads[0]).toEqual({ reason: "Entered twice" });
  });
});

describe("MyPayslips (worker self-service view)", () => {
  it("displays cross-shop finalized and paid payslips, opens detail breakdown modal, and renders no manager edit controls", async () => {
    setSession({
      accessToken: "worker-access",
      refreshToken: "worker-refresh",
      user: {
        id: 10,
        username: "ana",
        full_name: "Ana Santos",
        role: "worker",
        must_change_password: false,
      },
      shops: [{ id: 1, name: "Spincredible North", slug: "north" }],
    });
    setActiveShopId(1);

    const myPayslips = [
      {
        id: 501,
        shop_id: 1,
        shop_name: "Spincredible North",
        user_id: 10,
        period_start: "2026-12-01",
        period_end: "2026-12-07",
        status: "paid",
        daily_rate_snapshot: 550,
        ot_hourly_rate_snapshot: 85,
        fold_rate_snapshot: 12,
        total_days: 5,
        basic_pay: 2750,
        total_ot_hours: 2,
        ot_pay: 170,
        total_folds: 25,
        fold_commission: 300,
        gross_pay: 3220,
        total_additions: 100,
        total_deductions: 500,
        net_pay: 2820,
        daily_breakdown: [
          {
            attendance_id: 1,
            work_date: "2026-12-01",
            day_fraction: 1,
            ot_hours: 2,
            shop_day_folds: 50,
            on_duty_count: 2,
            auto_fold_share: 25,
            fold_share_override: null,
            effective_fold_share: 25,
            basic_pay: 550,
            ot_pay: 170,
            fold_commission: 300,
            day_total: 1020,
          },
        ],
        adjustments: [
          {
            id: 61,
            adjustment_date: "2026-12-04",
            type: "cash_advance",
            amount: 500,
            notes: "CA installment",
            payslip_id: 501,
            linked_expense_id: null,
          },
        ],
        paid_at: "2026-12-08T00:00:00.000Z",
        notes: "Paid in cash",
      },
      {
        id: 502,
        shop_id: 2,
        shop_name: "Spincredible South",
        user_id: 10,
        period_start: "2026-12-08",
        period_end: "2026-12-14",
        status: "finalized",
        daily_rate_snapshot: 550,
        ot_hourly_rate_snapshot: 85,
        fold_rate_snapshot: 12,
        total_days: 2,
        basic_pay: 1100,
        total_ot_hours: 0,
        ot_pay: 0,
        total_folds: 10,
        fold_commission: 120,
        gross_pay: 1220,
        total_additions: 0,
        total_deductions: 0,
        net_pay: 1220,
        daily_breakdown: [],
        adjustments: [],
        paid_at: null,
        notes: null,
      },
    ];

    const fetchMock = vi.fn((url) => {
      if (String(url).includes("/payroll/payslips/mine")) {
        return Promise.resolve(jsonResponse(200, { payslips: myPayslips }));
      }
      return Promise.resolve(jsonResponse(404, { message: "Not found" }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const popupDoc = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
    const openSpy = vi.fn(() => ({ document: popupDoc }));
    vi.stubGlobal("open", openSpy);

    renderWithQuery(<MyPayslips />, { shop: null });

    expect(
      await screen.findByText("Spincredible North")
    ).toBeInTheDocument();
    expect(screen.getByText("Spincredible South")).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(screen.getByText("Finalized")).toBeInTheDocument();
    expect(screen.getByText("₱2820.00")).toBeInTheDocument();
    expect(screen.getAllByText("₱1220.00").length).toBeGreaterThanOrEqual(1);

    // Zero manager edit controls
    expect(screen.queryByRole("button", { name: "New Payslip" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Finalize" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark Paid" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Draft" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Log Adjustment / CA" })
    ).toBeNull();

    // Detail breakdown modal
    fireEvent.click(
      screen.getByRole("button", { name: "View breakdown for payslip #501" })
    );
    const dialog = screen.getByRole("dialog", {
      name: "Payslip #501 · Spincredible North",
    });
    expect(within(dialog).getByText("2026-12-01")).toBeInTheDocument();
    expect(within(dialog).getByText("CA installment")).toBeInTheDocument();
    expect(within(dialog).getByText("Paid in cash")).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Print Payslip" })
    );
    const printModal = screen.getByRole("dialog", { name: "Print Payslip" });
    fireEvent.click(
      within(printModal).getByRole("button", {
        name: "Print on Half Letter Paper",
      })
    );
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(popupDoc.write).toHaveBeenCalledWith(
      expect.stringContaining("size: 8.5in 5.5in;")
    );
    expect(popupDoc.write).toHaveBeenCalledWith(
      expect.stringContaining("₱2820.00")
    );
  });

  it("paginates PayslipsPanel and AdjustmentsPanel at 15 entries per page", async () => {
    const payslips = Array.from({ length: 18 }, (_, i) => ({
      id: 700 + i,
      shop_id: 1,
      shop_name: "Spincredible",
      user_id: 10,
      username: "ana",
      full_name: "Ana Santos",
      period_start: "2026-12-01",
      period_end: "2026-12-07",
      status: "draft",
      daily_rate_snapshot: 550,
      ot_hourly_rate_snapshot: 85,
      fold_rate_snapshot: 12,
      total_days: 1,
      basic_pay: 550,
      total_ot_hours: 0,
      ot_pay: 0,
      total_folds: 0,
      fold_commission: 0,
      gross_pay: 550,
      total_additions: 0,
      total_deductions: 0,
      net_pay: 550,
      daily_breakdown: [],
      linked_expense_id: null,
      paid_at: null,
      notes: `Payslip note #${i + 1}`,
    }));

    const adjustments = Array.from({ length: 18 }, (_, i) => ({
      id: 900 + i,
      shop_id: 1,
      user_id: 10,
      username: "ana",
      full_name: "Ana Santos",
      adjustment_date: "2026-12-10",
      type: "cash_advance",
      amount: 100,
      notes: `Adjustment note #${i + 1}`,
      payslip_id: null,
      linked_expense_id: null,
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn((url) => {
        const u = String(url);
        if (u.includes("/payroll/profiles")) {
          return Promise.resolve(jsonResponse(200, SAMPLE_WORKERS));
        }
        if (u.includes("/payroll/adjustments")) {
          return Promise.resolve(jsonResponse(200, { adjustments }));
        }
        if (u.includes("/payroll/payslips")) {
          return Promise.resolve(jsonResponse(200, { payslips }));
        }
        return Promise.resolve(jsonResponse(200, {}));
      })
    );

    renderWithQuery(<Payroll />);

    expect(await screen.findByText("Showing 1–15 of 18")).toBeInTheDocument();
    expect(screen.getByText("#700")).toBeInTheDocument();
    expect(screen.queryByText("#715")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    expect(await screen.findByText("Showing 16–18 of 18")).toBeInTheDocument();
    expect(screen.getByText("#715")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Adjustments & CA" }));
    expect(await screen.findByText("Showing 1–15 of 18")).toBeInTheDocument();
    expect(screen.getByText("Adjustment note #1")).toBeInTheDocument();
    expect(screen.queryByText("Adjustment note #16")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    expect(await screen.findByText("Showing 16–18 of 18")).toBeInTheDocument();
    expect(screen.getByText("Adjustment note #16")).toBeInTheDocument();
  });
});
