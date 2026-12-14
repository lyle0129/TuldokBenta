/**
 * Feature: Worker Daily Overview (End-of-Day Single-Day Reporting View)
 * Subject: pages/DailyOverview.jsx, components/shared/navItems.js, App.jsx
 */
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import DailyOverview from "../pages/DailyOverview";
import RequireRole from "../components/shared/RequireRole";
import {
  ROLES,
  accessForPath,
  visibleGroups,
} from "../components/shared/navItems";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";
import { todayISODate, shiftDay } from "../utils/dateRange";
import { clearSession, setSession } from "../utils/session";

const today = todayISODate();
const yesterday = shiftDay(today, -1);
const threeDaysAgo = shiftDay(today, -3);

const PAYMENT_METHODS = [
  { id: 1, code: "cash", label: "Cash", icon: "banknote", is_active: true },
  { id: 2, code: "gcash", label: "GCash", icon: "smartphone", is_active: true },
];

const CLOSED_TODAY = [
  // Opened & paid today via cash: Wash & Dry 2*100 + Detergent 1*25 = 225
  {
    id: 1,
    invoice_number: "INV-0101",
    customer_name: "Maria Santos",
    paid_using: "cash",
    created_at: `${today}T09:00:00`,
    paid_at: `${today}T10:30:00`,
    items: [
      { type: "service", service_name: "Wash & Dry", qty: 2, price: 100 },
      { type: "item", item_name: "Detergent", qty: 1, price: 25 },
    ],
  },
  // Opened yesterday, paid today via gcash: Comforter Wash 1*150 = 150
  {
    id: 2,
    invoice_number: "INV-0095",
    customer_name: "Jose Rizal",
    paid_using: "gcash",
    created_at: `${yesterday}T14:00:00`,
    paid_at: `${today}T11:15:00`,
    items: [
      { type: "service", service_name: "Comforter Wash", qty: 1, price: 150 },
    ],
  },
];

const OPEN_SALES = [
  // Opened today, still unpaid: Wash & Dry 1*100 = 100
  {
    id: 10,
    invoice_number: "INV-0102",
    customer_name: "Ana Cruz",
    created_at: `${today}T13:00:00`,
    items: [
      { type: "service", service_name: "Wash & Dry", qty: 1, price: 100 },
    ],
  },
  // Multi-day open ticket (3 days ago), still unpaid: 250
  {
    id: 11,
    invoice_number: "INV-0080",
    customer_name: "Pedro Penduko",
    created_at: `${threeDaysAgo}T16:00:00`,
    items: [
      { type: "service", service_name: "Dry Clean", qty: 1, price: 250 },
    ],
  },
];

describe("DailyOverview page", () => {
  let requestedUrls;

  beforeEach(() => {
    requestedUrls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        const href = String(url);
        requestedUrls.push(href);
        if (href.includes("/closed-sales?")) {
          return { ok: true, json: async () => CLOSED_TODAY };
        }
        if (href.includes("/open-sales")) {
          return { ok: true, json: async () => OPEN_SALES };
        }
        if (href.includes("/payment-methods")) {
          return { ok: true, json: async () => PAYMENT_METHODS };
        }
        return { ok: true, json: async () => [] };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearSession();
    localStorage.clear();
  });

  const windowRequests = () =>
    requestedUrls.filter((url) => url.includes("/closed-sales?paidlow="));

  const paramOf = (url, key) =>
    decodeURIComponent(new URL(url, "http://x").searchParams.get(key));

  it("locks queries to today and renders filter controls without date pickers, XLSX export, trend charts, or Item categories", async () => {
    const { container } = renderWithQuery(<DailyOverview />);

    await waitFor(() => expect(windowRequests().length).toBeGreaterThan(0));
    await screen.findByText("Collected");

    const url = windowRequests()[0];
    const paidlow = paramOf(url, "paidlow");
    const createdhigh = paramOf(url, "createdhigh");
    expect(new Date(`${paidlow}Z`).getDate()).toBe(new Date().getDate());
    expect(new Date(`${createdhigh}Z`).getDate()).toBe(new Date().getDate());

    // Excluded controls & sections
    expect(container.querySelectorAll('input[type="date"]')).toHaveLength(0);
    expect(screen.queryByRole("tab", { name: /today/i })).toBeNull();
    expect(screen.queryByRole("tab", { name: /last 7 days/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /export xlsx/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Charts$/i })).toBeNull();
    expect(screen.queryByText("Item categories")).toBeNull();

    // Included filter bar controls
    expect(screen.getByLabelText("Payment method")).toBeInTheDocument();
    expect(screen.getByLabelText("Contains")).toBeInTheDocument();
    expect(screen.getByLabelText("Search sales")).toBeInTheDocument();
  });

  it("renders Collected, Booked, Outstanding StatTiles and Payment methods breakdown", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("Collected");

    const collectedTile = screen
      .getByText("Collected")
      .closest("div").parentElement.parentElement;
    // Closed today: INV-0101 (225) + INV-0095 (150) = 375
    expect(within(collectedTile).getByText("₱375.00")).toBeInTheDocument();
    expect(within(collectedTile).getByText("2 payments")).toBeInTheDocument();
    expect(
      within(collectedTile).getByText("from today's bookings").parentElement
    ).toHaveTextContent("₱225.00");
    expect(
      within(collectedTile).getByText("from earlier bookings").parentElement
    ).toHaveTextContent("₱150.00");

    const bookedTile = screen
      .getByText("Booked")
      .closest("div").parentElement.parentElement;
    // Today's bookings: INV-0101 (225 paid) + INV-0102 (100 unpaid) = 325
    expect(within(bookedTile).getByText("₱325.00")).toBeInTheDocument();
    expect(within(bookedTile).getByText("2 opened")).toBeInTheDocument();
    expect(
      within(bookedTile).getByText("paid").parentElement
    ).toHaveTextContent("₱225.00");
    expect(
      within(bookedTile).getByText("still unpaid").parentElement
    ).toHaveTextContent("₱100.00");

    const outstandingTile = screen
      .getByText("Outstanding")
      .closest("div").parentElement.parentElement;
    expect(within(outstandingTile).getByText("₱350.00")).toBeInTheDocument();
    expect(within(outstandingTile).getByText("2 unpaid")).toBeInTheDocument();

    expect(screen.getByText("Payment methods")).toBeInTheDocument();
    expect(screen.getByText("Cash", { selector: "h4" })).toBeInTheDocument();
    expect(screen.getByText("GCash", { selector: "h4" })).toBeInTheDocument();
  });

  it("renders Services sold and Items used open by default and collapsible", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("Services sold");

    const servicesToggle = screen.getByRole("button", {
      name: /Services sold/i,
    });
    const itemsToggle = screen.getByRole("button", {
      name: /Items used/i,
    });
    expect(servicesToggle).toHaveAttribute("aria-expanded", "true");
    expect(itemsToggle).toHaveAttribute("aria-expanded", "true");

    // Wash & Dry: qty 2 (INV-0101) + qty 1 (INV-0102) = 3, ₱300.00
    const serviceRow = screen.getByText("Wash & Dry").closest("tr");
    expect(serviceRow).toHaveTextContent("3");
    expect(serviceRow).toHaveTextContent("₱300.00");
    expect(screen.queryByText("Comforter Wash")).toBeNull();

    // Items used: Detergent qty 1, ₱25.00
    const itemRow = screen.getByText("Detergent").closest("tr");
    expect(itemRow).toHaveTextContent("1");
    expect(itemRow).toHaveTextContent("₱25.00");

    // Collapsing hides table rows
    fireEvent.click(servicesToggle);
    expect(servicesToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Wash & Dry")).toBeNull();
  });

  it("keeps Booked today and Carried over collapsed by default and expands on click", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("Collected");

    const bookedToggle = screen.getByRole("button", {
      name: /Booked today \(2\)/i,
    });
    const carriedToggle = screen.getByRole("button", {
      name: /Carried over from before today \(2\)/i,
    });
    expect(bookedToggle).toHaveAttribute("aria-expanded", "false");
    expect(carriedToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("INV-0101")).toBeNull();
    expect(screen.queryByText("INV-0080")).toBeNull();

    fireEvent.click(bookedToggle);
    expect(bookedToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("INV-0101")).toBeInTheDocument();
    expect(screen.getByText("INV-0102")).toBeInTheDocument();

    fireEvent.click(carriedToggle);
    expect(carriedToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("INV-0095")).toBeInTheDocument();
    expect(screen.getByText("INV-0080")).toBeInTheDocument();
  });

  it("filters today's view by search, payment method, line type, and Reset", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("Collected");

    fireEvent.change(screen.getByLabelText("Payment method"), {
      target: { value: "gcash" },
    });

    const collectedTile = screen
      .getByText("Collected")
      .closest("div").parentElement.parentElement;
    // Only INV-0095 (₱150 via gcash) matches collected
    expect(
      within(collectedTile).getByText("₱150.00", { selector: "p" })
    ).toBeInTheDocument();

    // Reset restores full collected total (₱375.00)
    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));
    expect(within(collectedTile).getByText("₱375.00")).toBeInTheDocument();

    // Search filter narrows open + closed sales
    fireEvent.change(screen.getByLabelText("Search sales"), {
      target: { value: "Pedro" },
    });
    expect(
      screen.getByRole("button", { name: /Carried over from before today \(1\)/i })
    ).toBeInTheDocument();
  });

  it("surfaces an error alert on failed load instead of zeroes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        json: async () => ({ message: "Server unavailable" }),
      }))
    );

    renderWithQuery(<DailyOverview />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(screen.queryByText("Collected")).toBeNull();
  });
});

describe("DailyOverview access & navigation", () => {
  afterEach(() => {
    clearSession();
    localStorage.clear();
  });

  it("places Daily Overview under Sales for worker, manager, and super_admin", () => {
    for (const role of [ROLES.WORKER, ROLES.MANAGER, ROLES.SUPER_ADMIN]) {
      const salesGroup = visibleGroups(role).find((g) => g.id === "sales");
      expect(salesGroup.items.map((i) => i.to)).toContain("/daily-overview");
    }
    expect(accessForPath("/daily-overview")).toEqual({
      roles: [ROLES.WORKER, ROLES.MANAGER, ROLES.SUPER_ADMIN],
      permission: null,
    });
  });

  it("admits a signed-in worker through RequireRole for /daily-overview", () => {
    setSession({
      accessToken: "access",
      refreshToken: "refresh",
      user: {
        id: 7,
        username: "worker1",
        role: ROLES.WORKER,
        must_change_password: false,
      },
      shops: [{ id: 1, name: "Spincredible", slug: "spincredible" }],
    });

    const { roles, permission } = accessForPath("/daily-overview");
    render(
      <MemoryRouter initialEntries={["/daily-overview"]}>
        <Routes>
          <Route
            path="/daily-overview"
            element={
              <RequireRole roles={roles} permission={permission}>
                <div data-testid="eod-ok">allowed</div>
              </RequireRole>
            }
          />
          <Route path="/open-sales" element={<div>till</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByTestId("eod-ok")).toHaveTextContent("allowed");
  });
});
