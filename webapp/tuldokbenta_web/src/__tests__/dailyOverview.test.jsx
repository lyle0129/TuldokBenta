/**
 * Feature: Worker Daily Overview (End-of-Day View) — ADR-005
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
  // Opened & paid today via cash: 2 * 100 = 200
  {
    id: 1,
    invoice_number: "INV-0101",
    customer_name: "Maria Santos",
    paid_using: "cash",
    created_at: `${today}T09:00:00`,
    paid_at: `${today}T10:30:00`,
    items: [
      { type: "service", service_name: "Wash & Dry", qty: 2, price: 100 },
    ],
  },
  // Opened yesterday, paid today via gcash: 1 * 150 = 150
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
  // Opened today, still unpaid: 1 * 100 = 100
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

  it("locks queries to today's local day and renders no date/preset pickers or trend charts", async () => {
    const { container } = renderWithQuery(<DailyOverview />);

    await waitFor(() => expect(windowRequests().length).toBeGreaterThan(0));
    await screen.findByText("Today's Collected");

    const url = windowRequests()[0];
    const paidlow = paramOf(url, "paidlow");
    const createdhigh = paramOf(url, "createdhigh");
    expect(new Date(`${paidlow}Z`).getDate()).toBe(new Date().getDate());
    expect(new Date(`${createdhigh}Z`).getDate()).toBe(new Date().getDate());

    // Strict scope: no date inputs, no preset tabs, no day-stepping controls, no Recharts/P&L.
    expect(container.querySelectorAll('input[type="date"]')).toHaveLength(0);
    expect(screen.queryByRole("tab", { name: /last 7 days/i })).toBeNull();
    expect(screen.queryByRole("tab", { name: /last 30 days/i })).toBeNull();
    expect(screen.queryByRole("tab", { name: /this month/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /previous day/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /next day/i })).toBeNull();
    expect(container.querySelector(".recharts-wrapper")).toBeNull();
    expect(screen.queryByText(/net profit/i)).toBeNull();
    expect(screen.queryByText(/expenses/i)).toBeNull();
  });

  it("renders Today's Collected total and per-payment-method breakdown", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("Today's Collected");

    const collectedTile = screen
      .getByText("Today's Collected")
      .closest("div").parentElement.parentElement;
    expect(within(collectedTile).getByText("₱350.00")).toBeInTheDocument();
    expect(within(collectedTile).getByText("2 payments")).toBeInTheDocument();
    expect(
      within(collectedTile).getByText("from today's bookings").parentElement
    ).toHaveTextContent("₱200.00");
    expect(
      within(collectedTile).getByText("from earlier bookings").parentElement
    ).toHaveTextContent("₱150.00");

    const drawerSection = screen.getByRole("region", {
      name: /Today's Collected by Payment Method/i,
    });
    const cashRow = within(drawerSection).getByText("Cash").closest("tr");
    expect(cashRow).toHaveTextContent("1");
    expect(cashRow).toHaveTextContent("₱200.00");

    const gcashRow = within(drawerSection).getByText("GCash").closest("tr");
    expect(gcashRow).toHaveTextContent("1");
    expect(gcashRow).toHaveTextContent("₱150.00");
  });

  it("renders Today's Booked summary split into Paid today vs Still unpaid", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("Today's Booked");

    const bookedTile = screen
      .getByText("Today's Booked")
      .closest("div").parentElement.parentElement;
    // Today's bookings: INV-0101 (₱200 paid) + INV-0102 (₱100 unpaid) = ₱300
    expect(within(bookedTile).getByText("₱300.00")).toBeInTheDocument();
    expect(within(bookedTile).getByText("2 opened today")).toBeInTheDocument();
    expect(
      within(bookedTile).getByText("Paid today").parentElement
    ).toHaveTextContent("₱200.00");
    expect(
      within(bookedTile).getByText("Still unpaid").parentElement
    ).toHaveTextContent("₱100.00");
  });

  it("renders All Currently Open (Unpaid) Sales including multi-day tickets and filters by search", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("All Currently Open (Unpaid) Sales");

    const openTile = screen
      .getByText("All Currently Open")
      .closest("div").parentElement.parentElement;
    // Open tickets: INV-0102 (₱100 today) + INV-0080 (₱250 from 3 days ago) = ₱350
    expect(within(openTile).getByText("₱350.00")).toBeInTheDocument();
    expect(within(openTile).getByText("2 open tickets")).toBeInTheDocument();

    const openSection = screen.getByRole("region", {
      name: /All Currently Open \(Unpaid\) Sales/i,
    });
    expect(within(openSection).getByText("INV-0102")).toBeInTheDocument();
    expect(within(openSection).getByText("Ana Cruz")).toBeInTheDocument();
    expect(within(openSection).getByText("Today")).toBeInTheDocument();

    expect(within(openSection).getByText("INV-0080")).toBeInTheDocument();
    expect(within(openSection).getByText("Pedro Penduko")).toBeInTheDocument();
    expect(within(openSection).getByText("3 days ago")).toBeInTheDocument();

    // Filter by customer name
    const search = within(openSection).getByRole("searchbox", {
      name: /search open sales/i,
    });
    fireEvent.change(search, { target: { value: "Pedro" } });

    expect(within(openSection).getByText("INV-0080")).toBeInTheDocument();
    expect(within(openSection).queryByText("INV-0102")).toBeNull();

    // Clear search and filter by invoice number
    fireEvent.click(
      within(openSection).getByRole("button", { name: /clear open sales search/i })
    );
    expect(within(openSection).getByText("INV-0102")).toBeInTheDocument();
    expect(within(openSection).getByText("INV-0080")).toBeInTheDocument();
  });

  it("renders Today's Services & Loads breakdown from today's booked sales", async () => {
    renderWithQuery(<DailyOverview />);
    await screen.findByText("Today's Services & Loads");

    // Wash & Dry: qty 2 (INV-0101) + qty 1 (INV-0102) = qty 3, ₱300.00
    const serviceRow = screen.getByText("Wash & Dry").closest("tr");
    expect(serviceRow).toHaveTextContent("3");
    expect(serviceRow).toHaveTextContent("₱300.00");
    // Comforter Wash was booked yesterday, so it is excluded from today's services tally.
    expect(screen.queryByText("Comforter Wash")).toBeNull();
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
    expect(screen.queryByText("Today's Collected")).toBeNull();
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
