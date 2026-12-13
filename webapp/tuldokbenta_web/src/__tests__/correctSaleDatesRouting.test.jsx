/**
 * Subject: hooks/useCorrectSaleDates.js + ListSales + ListClosedSales (`sales.correct_dates`)
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import ListSales from "../components/open-sales/ListSales";
import ListClosedSales from "../components/closed-sales/ListClosedSales";
import { renderWithQuery, createTestQueryClient } from "./utils/renderWithQuery";
import { setSession, setActiveShopId } from "../utils/session";
import { PERMISSIONS } from "../utils/permissions";

const OPEN_SALE = {
  id: 41,
  shop_id: 2,
  invoice_number: "INV-0041",
  customer_name: "Maria",
  created_at: "2026-12-01T08:00:00Z",
  items: [{ type: "item", item_name: "Detergent", qty: 1, price: 50 }],
};

const CLOSED_SALE = {
  id: 52,
  shop_id: 2,
  invoice_number: "INV-0052",
  customer_name: "Juan",
  paid_using: "cash",
  created_at: "2026-12-01T08:00:00Z",
  paid_at: "2026-12-01T09:00:00Z",
  items: [{ type: "item", item_name: "Soap", qty: 2, price: 30 }],
};

const signInAs = (role, permissions) => {
  setSession({
    accessToken: "access",
    refreshToken: "refresh",
    user: {
      id: 1,
      username: "user1",
      role,
      must_change_password: false,
      ...(permissions !== undefined ? { permissions } : {}),
    },
    shops: [{ id: 2, name: "Shop 2", slug: "shop-2" }],
  });
  setActiveShopId(2);
};

const stubSaleListFetch = () => {
  const calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      const method = options?.method ?? "GET";
      calls.push({ url: String(url), method, headers: options?.headers });
      if (String(url).includes("/dates") && method === "PATCH") {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (String(url).includes("/shop-profile")) {
        return { ok: true, status: 200, json: async () => ({ name: "Shop 2" }) };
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

describe("sales.correct_dates visibility and routing", () => {
  it("hides Fix date / Fix dates for workers and managers without sales.correct_dates", () => {
    stubSaleListFetch();

    signInAs("worker", [PERMISSIONS.SALES_CORRECT_DATES]);
    const { rerender } = renderWithQuery(
      <ListSales
        openSales={[OPEN_SALE]}
        deleteOpenSale={vi.fn()}
        updateOpenSale={vi.fn()}
        paySale={vi.fn()}
        inventory={[]}
        services={[]}
      />,
      { shop: null }
    );
    expect(screen.queryByRole("button", { name: "Fix date" })).toBeNull();

    signInAs("manager", [PERMISSIONS.TRASH_VIEW]);
    rerender(
      <ListClosedSales
        closedSales={[CLOSED_SALE]}
        revertSale={vi.fn()}
        updateClosedSale={vi.fn()}
        deleteClosedSale={vi.fn()}
      />
    );
    expect(screen.queryByRole("button", { name: "Fix dates" })).toBeNull();
  });

  it("shows Fix date on ListSales for a manager with sales.correct_dates and sends PATCH /sales/open/:id/dates with X-Shop-Id", async () => {
    const calls = stubSaleListFetch();
    const client = createTestQueryClient();
    signInAs("manager", [PERMISSIONS.SALES_CORRECT_DATES]);

    renderWithQuery(
      <ListSales
        openSales={[OPEN_SALE]}
        deleteOpenSale={vi.fn()}
        updateOpenSale={vi.fn()}
        paySale={vi.fn()}
        inventory={[]}
        services={[]}
      />,
      { client, shop: null }
    );

    fireEvent.click(screen.getByRole("button", { name: "Fix date" }));
    const dialog = screen.getByRole("dialog", { name: /Correct dates/i });
    const createdInput = within(dialog).getByLabelText("Created at");
    fireEvent.change(createdInput, { target: { value: "2026-12-01T10:30" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change Dates" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const patchCall = calls.find((c) => c.method === "PATCH");
    expect(patchCall.url).toMatch(/\/api\/sales\/open\/41\/dates$/);
    expect(patchCall.url).not.toContain("/admin/");
    expect(patchCall.headers["X-Shop-Id"]).toBe("2");
  });

  it("keeps PATCH /admin/sales/closed/:id/dates (without X-Shop-Id) for super_admin", async () => {
    const calls = stubSaleListFetch();
    const client = createTestQueryClient();
    signInAs("super_admin");

    renderWithQuery(
      <ListClosedSales
        closedSales={[CLOSED_SALE]}
        revertSale={vi.fn()}
        updateClosedSale={vi.fn()}
        deleteClosedSale={vi.fn()}
      />,
      { client, shop: null }
    );

    fireEvent.click(screen.getByRole("button", { name: "Fix dates" }));
    const dialog = screen.getByRole("dialog", { name: /Correct dates/i });
    const paidInput = within(dialog).getByLabelText("Paid at");
    fireEvent.change(paidInput, { target: { value: "2026-12-01T11:15" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change Dates" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const patchCall = calls.find((c) => c.method === "PATCH");
    expect(patchCall.url).toMatch(/\/api\/admin\/sales\/closed\/52\/dates$/);
    expect(patchCall.headers["X-Shop-Id"]).toBeUndefined();
  });
});
