import React from "react";
import { render as rtlRender, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { FeedbackProvider } from "../context/FeedbackContext";
import Payroll from "../pages/Payroll";

const render = (ui, options) =>
  rtlRender(ui, {
    wrapper: ({ children }) => <FeedbackProvider>{children}</FeedbackProvider>,
    ...options,
  });

const mockUsePayProfiles = vi.fn();

vi.mock("../hooks/usePayProfiles", () => ({
  usePayProfiles: () => mockUsePayProfiles(),
}));

vi.mock("../hooks/useCommissions", () => ({
  SPLIT_MODE_META: {
    even_on_duty: { label: "Even split (on duty)", shortLabel: "Even split", description: "", badgeClass: "" },
    proportional_day_fraction: { label: "Proportional (day fraction)", shortLabel: "Proportional", description: "", badgeClass: "" },
    manual: { label: "Manual per shift", shortLabel: "Manual", description: "", badgeClass: "" },
  },
  useCommissions: () => ({
    commissions: [],
    activeCommissions: [],
    isLoading: false,
    isFetching: false,
    error: null,
    mutationError: null,
    isSaving: false,
    resetError: vi.fn(),
    createCommission: vi.fn(),
    updateCommission: vi.fn(),
    toggleCommissionActive: vi.fn(),
    deleteCommission: vi.fn(),
  }),
}));

vi.mock("../hooks/usePayroll", () => ({
  PAYSLIP_STATUS_META: {
    draft: { label: "Draft", badgeClass: "" },
    finalized: { label: "Finalized", badgeClass: "" },
    paid: { label: "Paid", badgeClass: "" },
  },
  ADJUSTMENT_TYPE_META: {
    cash_advance: { label: "Cash Advance (CA)", isAddition: false, badgeClass: "" },
    shortage: { label: "Cashier Shortage", isAddition: false, badgeClass: "" },
    bonus: { label: "Bonus", isAddition: true, badgeClass: "" },
    other_deduction: { label: "Other Deduction", isAddition: false, badgeClass: "" },
  },
  computeLivePreviewTotals: () => ({ total_additions: 0, total_deductions: 0, net_pay: 0 }),
  usePayslips: () => ({
    payslips: [],
    isLoading: false,
    isFetching: false,
    error: null,
    mutationError: null,
    isPreviewing: false,
    isSaving: false,
    resetError: vi.fn(),
    previewPayslip: vi.fn(),
    createPayslip: vi.fn(),
    updatePayslipStatus: vi.fn(),
    deletePayslip: vi.fn(),
  }),
  usePayslipDetail: () => ({
    payslip: null,
    adjustments: [],
    isLoading: false,
    isFetching: false,
    error: null,
  }),
  usePayrollAdjustments: () => ({
    adjustments: [],
    isLoading: false,
    isFetching: false,
    error: null,
    mutationError: null,
    isSaving: false,
    resetError: vi.fn(),
    createAdjustment: vi.fn(),
    deleteAdjustment: vi.fn(),
  }),
}));

const SAMPLE_WORKERS = [
  {
    user_id: 5,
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
    user_id: 6,
    username: "ben",
    full_name: "Ben Cruz",
    role: "worker",
    is_active: true,
    manager_id: 2,
    has_profile: false,
    daily_rate: 0,
    ot_hourly_rate: 0,
    fold_rate: 0,
    standard_shift_hours: 8,
    half_day_threshold_hours: 4,
  },
];

describe("Payroll & PayProfilesPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Pay Profiles tab, worker rates, and Default rates badge", () => {
    mockUsePayProfiles.mockReturnValue({
      profiles: SAMPLE_WORKERS,
      isLoading: false,
      error: null,
      mutationError: null,
      isSaving: false,
      resetError: vi.fn(),
      saveProfile: vi.fn(),
    });

    render(<Payroll />);

    expect(screen.getByRole("heading", { name: "Payroll & Profiles" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Payslips" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    fireEvent.click(screen.getByRole("tab", { name: "Pay Profiles" }));
    expect(screen.getByRole("tab", { name: "Pay Profiles" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByText("Ana Santos")).toBeInTheDocument();
    expect(screen.getByText("Ben Cruz")).toBeInTheDocument();
    expect(screen.getByText("Default rates")).toBeInTheDocument();
  });

  it("validates half-day threshold <= standard shift hours and saves edited rates", async () => {
    const saveProfile = vi.fn().mockResolvedValue({ ok: true, data: SAMPLE_WORKERS[0] });
    mockUsePayProfiles.mockReturnValue({
      profiles: SAMPLE_WORKERS,
      isLoading: false,
      error: null,
      mutationError: null,
      isSaving: false,
      resetError: vi.fn(),
      saveProfile,
    });

    render(<Payroll />);

    fireEvent.click(screen.getByRole("tab", { name: "Pay Profiles" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit rates for Ben Cruz" }));

    const dialog = screen.getByRole("dialog", { name: /Edit Pay Profile/ });
    const dailyInput = within(dialog).getByLabelText("Daily Rate (₱/day)");
    const otInput = within(dialog).getByLabelText("OT Hourly Rate (₱/hr)");
    const foldInput = within(dialog).getByLabelText("Fold Rate (₱/fold)");
    const shiftInput = within(dialog).getByLabelText("Standard Shift Hours");
    const halfInput = within(dialog).getByLabelText("Half-Day Threshold (hrs)");
    const saveBtn = within(dialog).getByRole("button", { name: "Save Profile" });

    // Invalid: half-day > standard shift
    fireEvent.change(shiftInput, { target: { value: "6" } });
    fireEvent.change(halfInput, { target: { value: "7" } });
    expect(saveBtn).toBeDisabled();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /Half-day threshold hours must be between 0 and standard shift hours/
    );

    // Fix values and save
    fireEvent.change(dailyInput, { target: { value: "600" } });
    fireEvent.change(otInput, { target: { value: "90" } });
    fireEvent.change(foldInput, { target: { value: "15" } });
    fireEvent.change(shiftInput, { target: { value: "8" } });
    fireEvent.change(halfInput, { target: { value: "4" } });

    expect(saveBtn).toBeEnabled();
    fireEvent.click(saveBtn);

    await waitFor(() =>
      expect(saveProfile).toHaveBeenCalledWith(6, {
        daily_rate: 600,
        ot_hourly_rate: 90,
        fold_rate: 15,
        standard_shift_hours: 8,
        half_day_threshold_hours: 4,
      })
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Saved pay profile for Ben Cruz."
    );
  });

  it("shows empty state when no active workers are in scope", () => {
    mockUsePayProfiles.mockReturnValue({
      profiles: [],
      isLoading: false,
      error: null,
      mutationError: null,
      isSaving: false,
      resetError: vi.fn(),
      saveProfile: vi.fn(),
    });

    render(<Payroll />);

    fireEvent.click(screen.getByRole("tab", { name: "Pay Profiles" }));
    expect(
      screen.getByText("No active workers in your scope for this shop.")
    ).toBeInTheDocument();
  });
});
