import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FeedbackProvider } from "../context/FeedbackContext";
import { buildSaleItems } from "../utils/buildSaleItems";

const apiMocks = vi.hoisted(() => ({
  getCommissionTypes: vi.fn(),
  createCommissionType: vi.fn(),
  updateCommissionType: vi.fn(),
  deleteCommissionType: vi.fn(),
  getPayProfiles: vi.fn(),
  upsertPayProfile: vi.fn(),
}));

vi.mock("../api", () => apiMocks);
vi.mock("../hooks/useActiveShop", () => ({
  useActiveShopId: () => 2,
  useActiveShop: () => ({ shopId: 2, shop: { id: 2, name: "Main Shop" }, shops: [] }),
}));

import CommissionsPanel from "../components/payroll/CommissionsPanel";
import PayProfilesPanel from "../components/payroll/PayProfilesPanel";
import PayslipDocument from "../components/payroll/PayslipDocument";
import AddServiceModal from "../components/services/AddServiceModal";
import EditServiceModal from "../components/services/EditServiceModal";
import ServicesList from "../components/services/ServicesList";
import AddItemModal from "../components/inventory/AddItemModal";
import EditItemModal from "../components/inventory/EditItemModal";
import InventoryList from "../components/inventory/InventoryList";

const COMMISSION_TYPES = [
  {
    id: 1,
    shop_id: 2,
    code: "fold",
    name: "Fold",
    unit_label: "fold",
    default_rate: 5,
    split_mode: "even_on_duty",
    is_active: true,
    service_count: 2,
  },
  {
    id: 2,
    shop_id: 2,
    code: "pressing",
    name: "Pressing",
    unit_label: "pc",
    default_rate: 10,
    split_mode: "proportional_day_fraction",
    is_active: true,
    service_count: 1,
  },
  {
    id: 3,
    shop_id: 2,
    code: "delivery",
    name: "Delivery",
    unit_label: "trip",
    default_rate: 30,
    split_mode: "manual",
    is_active: false,
    service_count: 0,
  },
];

const renderWithProviders = (ui) => {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <FeedbackProvider>{ui}</FeedbackProvider>
    </QueryClientProvider>
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.getCommissionTypes.mockResolvedValue({ commissions: COMMISSION_TYPES });
  apiMocks.createCommissionType.mockResolvedValue({
    commission: { ...COMMISSION_TYPES[0], id: 4, code: "dry_clean", name: "Dry Clean" },
  });
  apiMocks.updateCommissionType.mockResolvedValue({
    commission: { ...COMMISSION_TYPES[0], is_active: false },
  });
  apiMocks.deleteCommissionType.mockResolvedValue({ deleted: true, id: 1 });
  apiMocks.getPayProfiles.mockResolvedValue([
    {
      user_id: 11,
      username: "rhod",
      full_name: "Rhod",
      role: "worker",
      is_active: true,
      has_profile: true,
      daily_rate: 500,
      ot_hourly_rate: 62.5,
      fold_rate: 7,
      standard_shift_hours: 8,
      half_day_threshold_hours: 4,
      commission_rates: [
        { commission_type_id: 1, code: "fold", rate: 7, is_enabled: true },
        { commission_type_id: 2, code: "pressing", rate: null, is_enabled: false },
      ],
    },
  ]);
  apiMocks.upsertPayProfile.mockResolvedValue({ user_id: 11 });
});

afterEach(() => cleanup());

describe("CommissionsPanel", () => {
  it("lists commissions, creates a new commission, toggles active status, and deletes", async () => {
    renderWithProviders(<CommissionsPanel />);

    expect(await screen.findByText("Fold")).toBeInTheDocument();
    expect(screen.getByText("Pressing")).toBeInTheDocument();
    expect(screen.getByText("Delivery")).toBeInTheDocument();
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText("Even split")).toBeInTheDocument();
    expect(screen.getByText("Proportional")).toBeInTheDocument();
    expect(screen.getByText("Manual")).toBeInTheDocument();

    // Pause Fold
    fireEvent.click(screen.getByRole("button", { name: "Pause Fold" }));
    await waitFor(() =>
      expect(apiMocks.updateCommissionType).toHaveBeenCalledWith(1, {
        is_active: false,
      })
    );

    // Create new commission
    fireEvent.click(screen.getByRole("button", { name: "New Commission" }));
    fireEvent.change(screen.getByLabelText("Commission Name"), {
      target: { value: "Dry Clean" },
    });
    fireEvent.change(screen.getByLabelText("Unit Label"), {
      target: { value: "pc" },
    });
    fireEvent.change(screen.getByLabelText("Default Rate (₱/unit)"), {
      target: { value: "18" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Commission" }));
    await waitFor(() =>
      expect(apiMocks.createCommissionType).toHaveBeenCalledWith({
        name: "Dry Clean",
        unit_label: "pc",
        default_rate: 18,
        split_mode: "even_on_duty",
        is_active: true,
      })
    );

    // Edit Pressing
    fireEvent.click(screen.getByRole("button", { name: "Edit Pressing" }));
    fireEvent.change(screen.getByLabelText("Default Rate (₱/unit)"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(apiMocks.updateCommissionType).toHaveBeenCalledWith(2, {
        name: "Pressing",
        unit_label: "pc",
        default_rate: 12,
        split_mode: "proportional_day_fraction",
        is_active: true,
      })
    );

    // Delete Delivery
    fireEvent.click(screen.getByRole("button", { name: "Delete Delivery" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(apiMocks.deleteCommissionType).toHaveBeenCalledWith(3, undefined)
    );
  });
});

describe("Services multi-commission configuration & badges", () => {
  const activeTypes = COMMISSION_TYPES.filter((c) => c.is_active);

  it("AddServiceModal submits commissions array and synced fold_count", () => {
    const onSubmit = vi.fn();
    render(
      <AddServiceModal
        open
        onClose={vi.fn()}
        onSubmit={onSubmit}
        commissionTypes={activeTypes}
      />
    );

    fireEvent.change(screen.getByLabelText("Service Name"), {
      target: { value: "Bundle" },
    });
    fireEvent.change(screen.getByLabelText("Price (₱)"), {
      target: { value: "250" },
    });

    fireEvent.click(screen.getByLabelText("Fold"));
    fireEvent.change(screen.getByLabelText("Fold units per qty"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByLabelText("Pressing"));
    fireEvent.change(screen.getByLabelText("Pressing units per qty"), {
      target: { value: "3" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add Service" }));
    expect(onSubmit).toHaveBeenCalledWith({
      service_name: "Bundle",
      price: 250,
      fold_count: 2,
      commissions: [
        { commission_type_id: 1, is_enabled: true, units_per_qty: 2 },
        { commission_type_id: 2, is_enabled: true, units_per_qty: 3 },
      ],
      freebies: [],
    });
  });

  it("EditServiceModal hydrates existing commissions and submits updates", () => {
    const onSubmit = vi.fn();
    render(
      <EditServiceModal
        service={{
          id: 5,
          service_name: "Bundle",
          price: 250,
          fold_count: 1,
          freebies: [],
          commissions: [
            { commission_type_id: 1, code: "fold", is_enabled: true, units_per_qty: 1 },
          ],
        }}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        commissionTypes={activeTypes}
      />
    );

    expect(screen.getByLabelText("Fold")).toBeChecked();
    expect(screen.getByLabelText("Pressing")).not.toBeChecked();

    fireEvent.click(screen.getByLabelText("Pressing"));
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(onSubmit).toHaveBeenCalledWith(5, {
      commissions: [
        { commission_type_id: 1, is_enabled: true, units_per_qty: 1 },
        { commission_type_id: 2, is_enabled: true, units_per_qty: 1 },
      ],
    });
  });

  it("ServicesList renders per-commission badges", () => {
    render(
      <ServicesList
        services={[
          {
            id: 5,
            service_name: "Bundle",
            price: 250,
            fold_count: 2,
            freebies: [],
            commissions: [
              { commission_type_id: 1, code: "fold", name: "Fold", units_per_qty: 2, is_enabled: true, is_active: true },
              { commission_type_id: 2, code: "pressing", name: "Pressing", units_per_qty: 1, is_enabled: true, is_active: true },
              { commission_type_id: 3, code: "delivery", name: "Delivery", units_per_qty: 1, is_enabled: true, is_active: false },
            ],
          },
        ]}
        canReorder={false}
        onMove={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getByText("2 Fold")).toBeInTheDocument();
    expect(screen.getByText("1 Pressing")).toBeInTheDocument();
    expect(screen.queryByText("1 Delivery")).toBeNull();
  });
});

describe("PayProfilesPanel per-commission rates", () => {
  it("displays per-commission rate badges and submits updated commission_rates", async () => {
    renderWithProviders(<PayProfilesPanel />);

    expect(await screen.findByText(/Fold: ₱7\.00\/fold/)).toBeInTheDocument();
    expect(screen.getByText(/Pressing: Off/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit rates for Rhod" }));

    const pressingCheckbox = screen.getByRole("checkbox", { name: /Pressing/ });
    expect(pressingCheckbox).not.toBeChecked();
    fireEvent.click(pressingCheckbox);
    fireEvent.change(screen.getByLabelText("Pressing rate"), {
      target: { value: "12" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save Profile" }));
    await waitFor(() =>
      expect(apiMocks.upsertPayProfile).toHaveBeenCalledWith(11, {
        daily_rate: 500,
        ot_hourly_rate: 62.5,
        fold_rate: 7,
        standard_shift_hours: 8,
        half_day_threshold_hours: 4,
        commission_rates: [
          { commission_type_id: 1, is_enabled: true, rate: 7 },
          { commission_type_id: 2, is_enabled: true, rate: 12 },
        ],
      })
    );
  });
});

describe("PayslipDocument commissions breakdown", () => {
  it("renders itemized multi-commission summary and daily rows", () => {
    render(
      <PayslipDocument
        payslip={{
          id: 9,
          full_name: "Rhod",
          username: "rhod",
          status: "finalized",
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          daily_rate_snapshot: 500,
          ot_hourly_rate_snapshot: 62.5,
          fold_rate_snapshot: 7,
          commission_rates_snapshot: [
            { code: "fold", name: "Fold", unit_label: "fold", rate: 7, is_enabled: true },
            { code: "pressing", name: "Pressing", unit_label: "pc", rate: 10, is_enabled: true },
            { code: "delivery", name: "Delivery", unit_label: "trip", rate: 30, is_enabled: true },
          ],
          commission_summary: [
            { code: "fold", name: "Fold", unit_label: "fold", split_mode: "even_on_duty", rate: 7, total_units: 4, total_amount: 28 },
            { code: "pressing", name: "Pressing", unit_label: "pc", split_mode: "even_on_duty", rate: 10, total_units: 4, total_amount: 40 },
            { code: "delivery", name: "Delivery", unit_label: "trip", split_mode: "manual", rate: 30, total_units: 2, total_amount: 60 },
          ],
          total_days: 1,
          basic_pay: 500,
          total_ot_hours: 0,
          ot_pay: 0,
          total_folds: 4,
          fold_commission: 28,
          total_commission: 128,
          gross_pay: 628,
          total_additions: 0,
          total_deductions: 0,
          net_pay: 628,
          daily_breakdown: [
            {
              attendance_id: 100,
              work_date: "2026-12-01",
              day_fraction: 1,
              ot_hours: 0,
              basic_pay: 500,
              ot_pay: 0,
              day_commission_total: 128,
              day_total: 628,
              commissions: [
                { code: "fold", name: "Fold", split_mode: "even_on_duty", shop_day_units: 8, eligible_count: 2, effective_units: 4, amount: 28, override: null },
                { code: "pressing", name: "Pressing", split_mode: "even_on_duty", shop_day_units: 4, eligible_count: 1, effective_units: 4, amount: 40, override: null },
                { code: "delivery", name: "Delivery", split_mode: "manual", shop_day_units: 0, eligible_count: 0, effective_units: 2, amount: 60, override: 2 },
              ],
            },
          ],
        }}
      />
    );

    expect(screen.getByText("Commissions Breakdown")).toBeInTheDocument();
    expect(screen.getByText("Fold Rate Snapshot")).toBeInTheDocument();
    expect(screen.getByText("Pressing Rate Snapshot")).toBeInTheDocument();
    expect(screen.getByText("Delivery Rate Snapshot")).toBeInTheDocument();
    expect(screen.getByText("2 (manual)")).toBeInTheDocument();
    expect(screen.getAllByText("₱128.00").length).toBeGreaterThanOrEqual(2);
  });

  it("renders legacy fold-only payslips cleanly", () => {
    render(
      <PayslipDocument
        payslip={{
          id: 2,
          full_name: "Ana",
          username: "ana",
          status: "paid",
          period_start: "2026-11-01",
          period_end: "2026-11-15",
          daily_rate_snapshot: 500,
          ot_hourly_rate_snapshot: 62.5,
          fold_rate_snapshot: 5,
          total_days: 1,
          basic_pay: 500,
          total_ot_hours: 0,
          ot_pay: 0,
          total_folds: 10,
          fold_commission: 50,
          gross_pay: 550,
          total_additions: 0,
          total_deductions: 0,
          net_pay: 550,
          daily_breakdown: [
            {
              attendance_id: 1,
              work_date: "2026-11-01",
              day_fraction: 1,
              ot_hours: 0,
              shop_day_folds: 20,
              on_duty_count: 2,
              effective_fold_share: 10,
              basic_pay: 500,
              ot_pay: 0,
              fold_commission: 50,
              day_total: 550,
            },
          ],
        }}
      />
    );

    expect(screen.getByText("Fold Rate Snapshot")).toBeInTheDocument();
    expect(screen.getAllByText("₱50.00").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("20 / 2 →")).toBeInTheDocument();
  });
});

describe("buildSaleItems commission snapshots", () => {
  it("snapshots only enabled active commissions with units > 0", () => {
    const items = buildSaleItems([
      {
        type: "service",
        id: 1,
        name: "Bundle",
        price: 250,
        quantity: 2,
        fold_count: 2,
        commissions: [
          { code: "fold", units_per_qty: 2, is_enabled: true, is_active: true },
          { code: "pressing", units_per_qty: 3, is_enabled: true, is_active: true },
          { code: "disabled_comm", units_per_qty: 1, is_enabled: false, is_active: true },
          { code: "paused_comm", units_per_qty: 1, is_enabled: true, is_active: false },
          { code: "zero_comm", units_per_qty: 0, is_enabled: true, is_active: true },
        ],
        freebies: [],
      },
    ]);

    expect(items).toEqual([
      {
        type: "service",
        service_name: "Bundle",
        qty: 2,
        price: 250,
        fold_count: 2,
        commissions: { fold: 2, pressing: 3 },
      },
    ]);
  });

  it("snapshots commission_amount on inventory items only when enabled and > 0", () => {
    const items = buildSaleItems([
      {
        type: "inventory",
        id: 1,
        name: "[Detergent] Ariel",
        price: 25,
        quantity: 3,
        commission_enabled: true,
        commission_amount: 2.5,
      },
      {
        type: "inventory",
        id: 2,
        name: "Plastic",
        price: 5,
        quantity: 1,
        commission_enabled: false,
        commission_amount: 2,
      },
    ]);

    expect(items).toEqual([
      {
        type: "item",
        item_name: "[Detergent] Ariel",
        qty: 3,
        price: 25,
        commission_amount: 2.5,
      },
      {
        type: "item",
        item_name: "Plastic",
        qty: 1,
        price: 5,
      },
    ]);
  });
});

describe("Inventory per-item commission UI", () => {
  it("AddItemModal validates and submits commission_enabled and commission_amount", () => {
    const onSubmit = vi.fn();
    render(
      <AddItemModal
        open
        onClose={vi.fn()}
        onSubmit={onSubmit}
        classifications={["Detergent"]}
      />
    );

    fireEvent.change(screen.getByLabelText("Item Name"), {
      target: { value: "[Detergent] Tide" },
    });
    fireEvent.change(screen.getByLabelText("Classification"), {
      target: { value: "Detergent" },
    });
    fireEvent.change(screen.getByLabelText("Price (₱)"), {
      target: { value: "25" },
    });
    fireEvent.click(screen.getByLabelText("Earn commission when sold"));

    // Invalid when enabled with blank/zero amount
    expect(screen.getByRole("button", { name: "Add Item" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Commission per item (₱)"), {
      target: { value: "2.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Item" }));

    expect(onSubmit).toHaveBeenCalledWith({
      item_name: "[Detergent] Tide",
      item_classification: "Detergent",
      stock: 0,
      price: 25,
      commission_enabled: true,
      commission_amount: 2.5,
      low_stock_notify: true,
      low_stock_threshold: null,
    });
  });

  it("EditItemModal hydrates commission fields and submits only changed fields", () => {
    const onSubmit = vi.fn();
    render(
      <EditItemModal
        item={{
          id: 7,
          item_name: "[Detergent] Tide",
          item_classification: "Detergent",
          stock: 10,
          price: 25,
          commission_enabled: true,
          commission_amount: 2.5,
        }}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    expect(screen.getByLabelText("Earn commission when sold")).toBeChecked();
    expect(screen.getByLabelText("Commission per item (₱)")).toHaveValue(2.5);

    fireEvent.change(screen.getByLabelText("Commission per item (₱)"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(onSubmit).toHaveBeenCalledWith(7, { commission_amount: 4 });
  });

  it("InventoryList displays Comm badge only for items with enabled commission > 0", () => {
    render(
      <InventoryList
        items={[
          { id: 1, item_name: "[Detergent] Tide", price: 25, stock: 10, commission_enabled: true, commission_amount: 2.5 },
          { id: 2, item_name: "Plastic", price: 5, stock: 10, commission_enabled: false, commission_amount: 2 },
        ]}
        canReorder={false}
        onMove={vi.fn()}
        onRestock={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getByText("Comm: ₱2.50 / sold")).toBeInTheDocument();
    expect(screen.queryByText("Comm: ₱2.00 / sold")).toBeNull();
  });
});

describe("fixed_amount (Item Sales) display across commission views", () => {
  it("CommissionsPanel shows per-item label and linked item count", async () => {
    apiMocks.getCommissionTypes.mockResolvedValue({
      commissions: [
        {
          id: 10,
          shop_id: 2,
          code: "item_sales",
          name: "Item Sales",
          unit_label: "₱",
          default_rate: 1,
          split_mode: "even_on_duty",
          calc_mode: "fixed_amount",
          is_active: true,
          service_count: 0,
          item_count: 4,
        },
      ],
    });

    renderWithProviders(<CommissionsPanel />);
    expect(
      await screen.findByText("Per-item ₱ (configured in Inventory)")
    ).toBeInTheDocument();
    expect(screen.getByText(/Linked items:/)).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
  });

  it("PayProfilesPanel shows Item Sales: On without rate input", async () => {
    apiMocks.getCommissionTypes.mockResolvedValue({
      commissions: [
        {
          id: 10,
          shop_id: 2,
          code: "item_sales",
          name: "Item Sales",
          unit_label: "₱",
          default_rate: 1,
          split_mode: "even_on_duty",
          calc_mode: "fixed_amount",
          is_active: true,
        },
      ],
    });
    apiMocks.getPayProfiles.mockResolvedValue([
      {
        user_id: 11,
        username: "rhod",
        full_name: "Rhod",
        role: "worker",
        is_active: true,
        has_profile: true,
        daily_rate: 500,
        ot_hourly_rate: 62.5,
        fold_rate: 0,
        standard_shift_hours: 8,
        half_day_threshold_hours: 4,
        commission_rates: [],
      },
    ]);

    renderWithProviders(<PayProfilesPanel />);
    expect(await screen.findByText("Item Sales: On")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit rates for Rhod" }));
    expect(screen.getByText("Per-item ₱ (Inventory)")).toBeInTheDocument();
  });

  it("PayslipDocument renders fixed_amount Item Sales as currency share", () => {
    render(
      <PayslipDocument
        payslip={{
          id: 15,
          full_name: "Rhod",
          username: "rhod",
          status: "finalized",
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          daily_rate_snapshot: 500,
          ot_hourly_rate_snapshot: 62.5,
          fold_rate_snapshot: 0,
          commission_rates_snapshot: [
            { code: "item_sales", name: "Item Sales", unit_label: "₱", calc_mode: "fixed_amount", rate: 1, is_enabled: true },
          ],
          commission_summary: [
            { code: "item_sales", name: "Item Sales", unit_label: "₱", split_mode: "even_on_duty", calc_mode: "fixed_amount", rate: 1, total_units: 6, total_amount: 6 },
          ],
          total_days: 1,
          basic_pay: 500,
          total_ot_hours: 0,
          ot_pay: 0,
          total_folds: 0,
          fold_commission: 0,
          total_commission: 6,
          gross_pay: 506,
          total_additions: 0,
          total_deductions: 0,
          net_pay: 506,
          daily_breakdown: [
            {
              attendance_id: 100,
              work_date: "2026-12-01",
              day_fraction: 1,
              ot_hours: 0,
              basic_pay: 500,
              ot_pay: 0,
              day_commission_total: 6,
              day_total: 506,
              commissions: [
                { code: "item_sales", name: "Item Sales", split_mode: "even_on_duty", calc_mode: "fixed_amount", shop_day_units: 12, eligible_count: 2, effective_units: 6, amount: 6, override: null },
              ],
            },
          ],
        }}
      />
    );

    expect(screen.getByText("Per-item ₱ (Inventory)")).toBeInTheDocument();
    expect(screen.getByText("(per-item share)")).toBeInTheDocument();
    expect(screen.getByText(/₱12\.00 \/ 2 →/)).toBeInTheDocument();
  });
});
