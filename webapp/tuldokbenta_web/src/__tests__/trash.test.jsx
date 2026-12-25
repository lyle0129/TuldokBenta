/**
 * Subject: pages/Trash.jsx, hooks/useTrash.js, and trash invalidation on delete mutations.
 */
import React from "react";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import Trash from "../pages/Trash";
import { useSaleMutations } from "../hooks/useSales";
import { useInventory } from "../hooks/useInventory";
import { useServices } from "../hooks/useServices";
import { usePaymentMethods } from "../hooks/usePaymentMethods";
import { queryKeys } from "../queryClient";
import {
  renderWithQuery,
  createTestQueryClient,
  withActiveShop,
} from "./utils/renderWithQuery.jsx";
import { setSession, setActiveShopId } from "../utils/session";
import { PERMISSIONS } from "../utils/permissions";

const withTrashRestore = (shopId = 1, role = "manager", permissions = [PERMISSIONS.TRASH_VIEW, PERMISSIONS.TRASH_RESTORE]) => {
  setSession({
    accessToken: "test-access",
    refreshToken: "test-refresh",
    user: { id: 1, username: "tester", role, must_change_password: false, permissions },
    shops: [{ id: shopId, name: `Shop ${shopId}`, slug: `shop-${shopId}` }],
  });
  setActiveShopId(shopId);
};

const TRASH_ITEMS = [
  {
    entity_type: "open_sales",
    id: 11,
    label: "Invoice #INV-0011",
    summary: "₱250.00 · 2 items · Maria",
    deleted_at: "2026-12-12T10:00:00Z",
    deleted_by_username: "ada",
    delete_reason: "Customer left",
    metadata: { invoice_number: "INV-0011" },
  },
  {
    entity_type: "closed_sales",
    id: 22,
    label: "Invoice #INV-0022",
    summary: "₱400.00 · Cash",
    deleted_at: "2026-12-12T09:00:00Z",
    deleted_by_username: "boss",
    delete_reason: "Duplicate entry",
    metadata: { invoice_number: "INV-0022", restocked_on_delete: true },
  },
  {
    entity_type: "inventory",
    id: 33,
    label: "Bleach",
    summary: "Soap · ₱35.00 · Stock 12",
    deleted_at: "2026-12-12T08:00:00Z",
    deleted_by_username: "ada",
    delete_reason: null,
    metadata: {},
  },
];

const stubTrashFetch = ({
  items = TRASH_ITEMS,
  restoreStatus = 200,
  restoreBody = { restored: true },
} = {}) => {
  const calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      const method = options?.method ?? "GET";
      const parsedBody = options?.body ? JSON.parse(options.body) : undefined;
      calls.push({ url: String(url), method, body: parsedBody });

      if (method === "GET" && String(url).includes("/trash")) {
        const u = new URL(String(url), "http://localhost");
        const type = u.searchParams.get("type") || "all";
        const filtered =
          type === "all" ? items : items.filter((it) => it.entity_type === type);
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: filtered, total: filtered.length }),
        };
      }

      if (method === "POST" && String(url).includes("/restore")) {
        return {
          ok: restoreStatus >= 200 && restoreStatus < 300,
          status: restoreStatus,
          json: async () => restoreBody,
        };
      }

      return { ok: true, status: 200, json: async () => [] };
    })
  );
  return calls;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Trash page", () => {
  it("loads deleted items and filters by entity type tab", async () => {
    const calls = stubTrashFetch();
    renderWithQuery(<Trash />, { shop: null });
    withTrashRestore(1);

    await waitFor(() =>
      expect(screen.getByText("Invoice #INV-0011")).toBeInTheDocument()
    );
    expect(screen.getByText("Invoice #INV-0022")).toBeInTheDocument();
    expect(screen.getByText("Bleach")).toBeInTheDocument();
    expect(screen.getByText(/Reason: Customer left/)).toBeInTheDocument();
    expect(screen.getByText("Restocked")).toBeInTheDocument();
    expect(screen.getByText("boss")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Closed Sales" }));

    await waitFor(() =>
      expect(
        calls.some((c) => c.url.includes("/trash?type=closed_sales"))
      ).toBe(true)
    );
    await waitFor(() =>
      expect(screen.getByText("Invoice #INV-0022")).toBeInTheDocument()
    );
    expect(screen.queryByText("Invoice #INV-0011")).toBeNull();
  });

  it("opens a restore confirmation dialog explaining stock re-deduction and renumbering and restores on confirm", async () => {
    const calls = stubTrashFetch({
      restoreBody: {
        restored: true,
        previous_invoice_number: "INV-0011",
        invoice_number: "INV-0000029",
      },
    });
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    renderWithQuery(<Trash />, { client, shop: null });
    withTrashRestore(1);

    await waitFor(() =>
      expect(screen.getByText("Invoice #INV-0011")).toBeInTheDocument()
    );

    // Click Restore on the open sale row
    const restoreButtons = screen.getAllByRole("button", { name: /restore/i });
    fireEvent.click(restoreButtons[0]);

    const dialog = screen.getByRole("dialog", { name: /restore invoice #inv-0011/i });
    expect(
      within(dialog).getByText(/re-deduct its item quantities from inventory stock/i)
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/next free invoice number/i)
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /confirm restore/i }));

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" && c.url.includes("/trash/open_sales/11/restore")
        )
      ).toBe(true)
    );

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        /restored "invoice #inv-0011" as inv-0000029\./i
      )
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    const invalidatedKeys = invalidateSpy.mock.calls.map((c) => c[0].queryKey);
    expect(invalidatedKeys).toContainEqual(queryKeys.trash(1));
    expect(invalidatedKeys).toContainEqual(queryKeys.openSales(1));
    expect(invalidatedKeys).toContainEqual(queryKeys.inventory(1));
    expect(invalidatedKeys).toContainEqual(queryKeys.nextInvoice(1));
  });

  it("explains stock re-deduction when restoring a closed sale with restocked_on_delete", async () => {
    stubTrashFetch();
    renderWithQuery(<Trash />, { shop: null });
    withTrashRestore(1);

    await waitFor(() =>
      expect(screen.getByText("Invoice #INV-0022")).toBeInTheDocument()
    );

    const restoreButtons = screen.getAllByRole("button", { name: /restore/i });
    fireEvent.click(restoreButtons[1]);

    const dialog = screen.getByRole("dialog", { name: /restore invoice #inv-0022/i });
    expect(
      within(dialog).getByText(/re-deduct those item quantities from inventory stock/i)
    ).toBeInTheDocument();
  });

  it("surfaces 409 conflict / stock-shortage errors inside the restore dialog", async () => {
    stubTrashFetch({
      restoreStatus: 409,
      restoreBody: {
        message: "Insufficient stock to restore sale",
        shortages: [{ item_name: "Detergent", needed: 5, available: 2 }],
      },
    });
    renderWithQuery(<Trash />, { shop: null });
    withTrashRestore(1);

    await waitFor(() =>
      expect(screen.getByText("Invoice #INV-0011")).toBeInTheDocument()
    );

    fireEvent.click(screen.getAllByRole("button", { name: /restore/i })[0]);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /confirm restore/i }));

    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        /insufficient stock to restore sale/i
      )
    );
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /Detergent: needs 5, available 2/
    );
  });

  it("hides Restore buttons and shows read-only note when trash.restore is not granted to a manager", async () => {
    stubTrashFetch();
    renderWithQuery(<Trash />, { shop: null });
    setSession({
      accessToken: "test-access",
      refreshToken: "test-refresh",
      user: {
        id: 2,
        username: "mgr1",
        role: "manager",
        must_change_password: false,
        permissions: [PERMISSIONS.TRASH_VIEW],
      },
      shops: [{ id: 1, name: "Shop 1", slug: "shop-1" }],
    });
    setActiveShopId(1);

    await waitFor(() =>
      expect(screen.getByText("Invoice #INV-0011")).toBeInTheDocument()
    );
    expect(screen.queryByRole("button", { name: /restore/i })).toBeNull();
    expect(screen.getByText(/read-only view/i)).toBeInTheDocument();
  });

  it("hides Restore buttons when the signed-in role is worker", async () => {
    stubTrashFetch();
    renderWithQuery(<Trash />, { shop: null });
    setSession({
      accessToken: "test-access",
      refreshToken: "test-refresh",
      user: { id: 2, username: "worker1", role: "worker", must_change_password: false },
      shops: [{ id: 1, name: "Shop 1", slug: "shop-1" }],
    });
    setActiveShopId(1);

    await waitFor(() =>
      expect(screen.getByText("Invoice #INV-0011")).toBeInTheDocument()
    );
    expect(screen.queryByRole("button", { name: /restore/i })).toBeNull();
  });

  it("invalidates entity-specific query keys for inventory, services, and payment_methods", async () => {
    const items = [
      {
        entity_type: "inventory",
        id: 3,
        label: "Bleach",
        summary: "Soap",
        deleted_at: "2026-12-12T08:00:00Z",
        deleted_by_username: "ada",
        delete_reason: null,
        metadata: {},
      },
      {
        entity_type: "services",
        id: 4,
        label: "Wash",
        summary: "₱150.00",
        deleted_at: "2026-12-12T08:00:00Z",
        deleted_by_username: "ada",
        delete_reason: null,
        metadata: {},
      },
      {
        entity_type: "payment_methods",
        id: 5,
        label: "GCash",
        summary: "gcash",
        deleted_at: "2026-12-12T08:00:00Z",
        deleted_by_username: "ada",
        delete_reason: null,
        metadata: {},
      },
    ];
    stubTrashFetch({ items });
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    renderWithQuery(<Trash />, { client, shop: null });
    withTrashRestore(1);
    await waitFor(() => expect(screen.getByText("Bleach")).toBeInTheDocument());

    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getAllByRole("button", { name: /restore/i })[i]);
      fireEvent.click(screen.getByRole("button", { name: /confirm restore/i }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }

    const keys = invalidateSpy.mock.calls.map((c) => c[0].queryKey);
    expect(keys).toContainEqual(queryKeys.inventory(1));
    expect(keys).toContainEqual(queryKeys.services(1));
    expect(keys).toContainEqual(queryKeys.paymentMethods(1));
    expect(keys).toContainEqual(queryKeys.trash(1));
  });

  it("expands and collapses full contents for deleted sales, expenses, and services", async () => {
    const detailedItems = [
      {
        entity_type: "closed_sales",
        id: 101,
        label: "INV-0008566",
        summary: "2 items · ₱170.00 · GCASH · Maria",
        deleted_at: "2026-12-14T12:56:02Z",
        deleted_by_username: "lyle",
        delete_reason: "Entered twice",
        metadata: {
          customer_name: "Maria",
          paid_using: "GCASH",
          paid_at: "2026-12-14T12:30:00Z",
          created_at: "2026-12-14T12:00:00Z",
          restocked_on_delete: true,
          total: 170,
          items: [
            { type: "service", service_name: "Full Service", qty: 1, price: "170.00" },
            { type: "item", item_name: "Plastic", qty: 1, price: 0 },
          ],
        },
      },
      {
        entity_type: "expenses",
        id: 102,
        label: "Electricity (2026-12-10)",
        summary: "₱2,500.00",
        deleted_at: "2026-12-14T11:00:00Z",
        deleted_by_username: "lyle",
        delete_reason: null,
        metadata: {
          expense_date: "2026-12-10",
          category_name: "Electricity",
          amount: 2500,
          source: "csv_import",
          is_adjustment: false,
          notes: "Full Meralco bill note for December branch meter",
        },
      },
      {
        entity_type: "services",
        id: 103,
        label: "Full Wash",
        summary: "₱180.00 · 2 freebies",
        deleted_at: "2026-12-14T10:00:00Z",
        deleted_by_username: "lyle",
        delete_reason: null,
        metadata: {
          price: 180,
          freebies: ["Plastic", { item_name: "Detergent", qty: 2 }],
        },
      },
    ];

    stubTrashFetch({ items: detailedItems });
    renderWithQuery(<Trash />, { shop: null });
    withTrashRestore(1);

    await waitFor(() =>
      expect(screen.getByText("INV-0008566")).toBeInTheDocument()
    );

    // Collapsed by default
    const toggles = screen.getAllByRole("button", { name: /show contents/i });
    expect(toggles).toHaveLength(3);
    toggles.forEach((btn) => expect(btn).toHaveAttribute("aria-expanded", "false"));
    expect(screen.queryByText("Full Service")).toBeNull();
    expect(screen.queryByText("Full Meralco bill note for December branch meter")).toBeNull();

    // Expand closed sale
    fireEvent.click(toggles[0]);
    expect(screen.getByRole("button", { name: /hide contents/i })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    const saleDetails = document.getElementById("trash-details-closed_sales-101");
    expect(within(saleDetails).getByText("Maria")).toBeInTheDocument();
    expect(within(saleDetails).getByText("GCASH")).toBeInTheDocument();
    expect(within(saleDetails).getByText("Full Service")).toBeInTheDocument();
    expect(within(saleDetails).getByText("Plastic")).toBeInTheDocument();
    expect(within(saleDetails).getByText("Free")).toBeInTheDocument();
    expect(within(saleDetails).getByText("Entered twice")).toBeInTheDocument();
    expect(within(saleDetails).getByText("Total")).toBeInTheDocument();
    expect(within(saleDetails).getByText("Record ID: #101")).toBeInTheDocument();

    // Collapse closed sale
    fireEvent.click(screen.getByRole("button", { name: /hide contents/i }));
    expect(screen.queryByText("Full Service")).toBeNull();

    // Expand expense & service
    const refreshedToggles = screen.getAllByRole("button", { name: /show contents/i });
    fireEvent.click(refreshedToggles[1]);
    fireEvent.click(refreshedToggles[2]);

    const expenseDetails = document.getElementById("trash-details-expenses-102");
    expect(within(expenseDetails).getByText("csv_import")).toBeInTheDocument();
    expect(
      within(expenseDetails).getByText("Full Meralco bill note for December branch meter")
    ).toBeInTheDocument();

    const serviceDetails = document.getElementById("trash-details-services-103");
    expect(within(serviceDetails).getByText("Plastic")).toBeInTheDocument();
    expect(within(serviceDetails).getByText("Detergent ×2")).toBeInTheDocument();
  });

  it("filters by Expenses and Expense Categories tabs and invalidates expense caches on restore", async () => {
    const items = [
      {
        entity_type: "expenses",
        id: 41,
        label: "Rent · ₱5000.00",
        summary: "2026-12-01",
        deleted_at: "2026-12-12T08:00:00Z",
        deleted_by_username: "ada",
        delete_reason: "Duplicate",
        metadata: {},
      },
      {
        entity_type: "expense_categories",
        id: 42,
        label: "Utilities",
        summary: "utilities",
        deleted_at: "2026-12-12T07:00:00Z",
        deleted_by_username: "ada",
        delete_reason: null,
        metadata: {},
      },
    ];
    const calls = stubTrashFetch({ items });
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    renderWithQuery(<Trash />, { client, shop: null });
    withTrashRestore(1);

    await waitFor(() =>
      expect(screen.getByText("Rent · ₱5000.00")).toBeInTheDocument()
    );
    expect(screen.getByText("Utilities")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Expenses" }));
    await waitFor(() =>
      expect(calls.some((c) => c.url.includes("/trash?type=expenses"))).toBe(true)
    );
    await waitFor(() => expect(screen.queryByText("Utilities")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /restore/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm restore/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("tab", { name: "Expense Categories" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.includes("/trash?type=expense_categories"))
      ).toBe(true)
    );
    await waitFor(() => expect(screen.getByText("Utilities")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /restore/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm restore/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const keys = invalidateSpy.mock.calls.map((c) => c[0].queryKey);
    expect(keys).toContainEqual(queryKeys.expenses(1));
    expect(keys).toContainEqual(queryKeys.expenseCategories(1));
    expect(keys).toContainEqual(queryKeys.trash(1));
  });
});

describe("delete mutations pass reason/restock and invalidate trash", () => {
  it("passes reason on deleteOpenSale and restock/reason on deleteClosedSale and invalidates trash", async () => {
    const calls = stubTrashFetch();
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    const captured = {};

    const Harness = () => {
      Object.assign(captured, useSaleMutations());
      return null;
    };

    withActiveShop(1);
    renderWithQuery(<Harness />, { client, shop: 1 });

    await captured.deleteOpenSale(10, "Wrong order");
    expect(calls.at(-1)).toMatchObject({
      method: "DELETE",
      body: { reason: "Wrong order" },
    });
    expect(calls.at(-1).url).toContain("/open-sales/10");

    await captured.deleteClosedSale(20, { restock: true, reason: "Voided" });
    expect(calls.at(-1)).toMatchObject({
      method: "DELETE",
      body: { restock: true, reason: "Voided" },
    });
    expect(calls.at(-1).url).toContain("/closed-sales/20");

    const keys = invalidateSpy.mock.calls.map((c) => c[0].queryKey);
    expect(keys).toContainEqual(queryKeys.trash(1));
    expect(keys).toContainEqual(queryKeys.closedSales(1));
    expect(keys).toContainEqual(queryKeys.inventory(1));
  });

  it("invalidates trash when deleting inventory, services, or payment methods", async () => {
    stubTrashFetch();
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    const inv = {};
    const svc = {};
    const pm = {};

    const Harness = () => {
      Object.assign(inv, useInventory());
      Object.assign(svc, useServices());
      Object.assign(pm, usePaymentMethods());
      return null;
    };

    renderWithQuery(<Harness />, { client, shop: 1 });

    await inv.deleteInventoryItem(1);
    await svc.deleteService(2);
    await pm.deletePaymentMethod(3);

    const trashInvalidations = invalidateSpy.mock.calls.filter(
      (c) => JSON.stringify(c[0].queryKey) === JSON.stringify(queryKeys.trash(1))
    );
    expect(trashInvalidations.length).toBe(3);
  });
});
