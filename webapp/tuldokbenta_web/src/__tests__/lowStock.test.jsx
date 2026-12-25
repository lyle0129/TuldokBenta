import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";
import { clearSession, setSession } from "../utils/session";
import {
  DEFAULT_LOW_STOCK_CONFIG,
  getItemStockStatus,
  getLowStockAlerts,
  lowStockPopupKey,
  readLowStockPopupState,
  shouldShowLowStockPopup,
} from "../utils/lowStock";
import LowStockNotifier from "../components/shared/LowStockNotifier";
import LowStockSettingsModal from "../components/inventory/LowStockSettingsModal";

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
});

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

describe("lowStock pure engine helpers", () => {
  it("classifies ignored, out_of_stock, low_stock, and ok items using per-item overrides", () => {
    const cfg = { ...DEFAULT_LOW_STOCK_CONFIG, default_threshold: 5 };
    expect(
      getItemStockStatus({ id: 1, stock: 0, low_stock_notify: false }, cfg)
    ).toBe("ignored");
    expect(
      getItemStockStatus({ id: 2, stock: 0, low_stock_notify: true }, cfg)
    ).toBe("out_of_stock");
    expect(
      getItemStockStatus({ id: 3, stock: 5, low_stock_notify: true }, cfg)
    ).toBe("low_stock");
    expect(
      getItemStockStatus(
        { id: 4, stock: 12, low_stock_notify: true, low_stock_threshold: 15 },
        cfg
      )
    ).toBe("low_stock");
    expect(
      getItemStockStatus({ id: 5, stock: 12, low_stock_notify: true }, cfg)
    ).toBe("ok");
  });

  it("handles reminder interval cooldown, smart new-item trigger, snooze, and role gating", () => {
    const alerts = getLowStockAlerts(
      [
        { id: 1, item_name: "Ariel", stock: 0, low_stock_notify: true },
        { id: 2, item_name: "Breeze", stock: 2, low_stock_notify: true },
        { id: 3, item_name: "Bleach", stock: 0, low_stock_notify: false },
      ],
      { default_threshold: 5, reminder_interval_hours: 5, smart_new_items: true }
    );
    expect(alerts.all.map((i) => i.item_name)).toEqual(["Ariel", "Breeze"]);

    const now = 10_000_000;
    // Excluded role -> hidden
    expect(
      shouldShowLowStockPopup({
        alerts,
        config: { ...DEFAULT_LOW_STOCK_CONFIG, notify_roles: ["manager"] },
        userRole: "worker",
        state: null,
        nowMs: now,
      })
    ).toBe(false);

    // Disabled engine -> hidden
    expect(
      shouldShowLowStockPopup({
        alerts,
        config: { ...DEFAULT_LOW_STOCK_CONFIG, enabled: false },
        userRole: "manager",
        state: null,
        nowMs: now,
      })
    ).toBe(false);

    // Dismissed 1h ago with same items -> hidden
    expect(
      shouldShowLowStockPopup({
        alerts,
        config: { ...DEFAULT_LOW_STOCK_CONFIG, reminder_interval_hours: 5, smart_new_items: true },
        userRole: "manager",
        state: { dismissedAt: now - 3600_000, dismissedIds: [1, 2] },
        nowMs: now,
      })
    ).toBe(false);

    // Dismissed 1h ago, new item #2 appears -> smart early alert shows
    expect(
      shouldShowLowStockPopup({
        alerts,
        config: { ...DEFAULT_LOW_STOCK_CONFIG, reminder_interval_hours: 5, smart_new_items: true },
        userRole: "manager",
        state: { dismissedAt: now - 3600_000, dismissedIds: [1] },
        nowMs: now,
      })
    ).toBe(true);

    // Strict timer (smart_new_items: false) stays quiet even for new item
    expect(
      shouldShowLowStockPopup({
        alerts,
        config: { ...DEFAULT_LOW_STOCK_CONFIG, reminder_interval_hours: 5, smart_new_items: false },
        userRole: "manager",
        state: { dismissedAt: now - 3600_000, dismissedIds: [1] },
        nowMs: now,
      })
    ).toBe(false);

    // Dismissed 5h ago -> shows again
    expect(
      shouldShowLowStockPopup({
        alerts,
        config: { ...DEFAULT_LOW_STOCK_CONFIG, reminder_interval_hours: 5 },
        userRole: "manager",
        state: { dismissedAt: now - 5 * 3600_000, dismissedIds: [1, 2] },
        nowMs: now,
      })
    ).toBe(true);

    // Active snooze suppresses even after interval or new item
    expect(
      shouldShowLowStockPopup({
        alerts,
        config: { ...DEFAULT_LOW_STOCK_CONFIG, reminder_interval_hours: 5, smart_new_items: true },
        userRole: "manager",
        state: { dismissedAt: now - 10 * 3600_000, snoozeUntil: now + 60_000, dismissedIds: [] },
        nowMs: now,
      })
    ).toBe(false);
  });
});

describe("LowStockNotifier popup", () => {
  const signInAs = (role = "manager") =>
    setSession({
      accessToken: "token",
      refreshToken: "refresh",
      user: { id: 1, username: "boss", full_name: "Boss", role },
      shops: [{ id: 1, name: "Main Shop", slug: "main" }],
    });

  it("shows flagged items, skips muted items, and persists Dismiss and Snooze 1h", async () => {
    signInAs("manager");
    vi.stubGlobal(
      "fetch",
      vi.fn((url) => {
        const u = String(url);
        if (u.includes("/shop-profile")) {
          return Promise.resolve(
            jsonResponse(200, {
              id: 1,
              name: "Main Shop",
              low_stock_config: {
                enabled: true,
                default_threshold: 5,
                reminder_interval_hours: 5,
                include_out_of_stock: true,
                notify_roles: ["super_admin", "manager", "worker"],
                smart_new_items: true,
              },
            })
          );
        }
        return Promise.resolve(
          jsonResponse(200, [
            { id: 1, item_name: "Ariel", stock: 0, low_stock_notify: true, low_stock_threshold: null },
            { id: 2, item_name: "Downy", stock: 3, low_stock_notify: true, low_stock_threshold: null },
            { id: 3, item_name: "Bleach", stock: 0, low_stock_notify: false, low_stock_threshold: null },
          ])
        );
      })
    );

    renderWithQuery(
      <MemoryRouter>
        <LowStockNotifier />
      </MemoryRouter>
    );

    expect(await screen.findByLabelText("Low stock alert")).toBeInTheDocument();
    expect(screen.getByText("Ariel")).toBeInTheDocument();
    expect(screen.getByText("Downy")).toBeInTheDocument();
    expect(screen.queryByText("Bleach")).toBeNull();
    expect(screen.getByRole("button", { name: "View Inventory" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Snooze 1h" }));
    await waitFor(() => expect(screen.queryByLabelText("Low stock alert")).toBeNull());
    const snoozedState = readLowStockPopupState(1);
    expect(snoozedState.snoozeUntil).toBeGreaterThan(Date.now());

    // Re-mount after clearing snooze to test Dismiss
    localStorage.removeItem(lowStockPopupKey(1));
    cleanup();
    renderWithQuery(
      <MemoryRouter>
        <LowStockNotifier />
      </MemoryRouter>
    );
    expect(await screen.findByLabelText("Low stock alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByLabelText("Low stock alert")).toBeNull());
    const dismissedState = readLowStockPopupState(1);
    expect(dismissedState.dismissedIds).toEqual([1, 2]);
  });
});

describe("LowStockSettingsModal", () => {
  it("saves updated shop interval/threshold and per-item mute/threshold overrides", async () => {
    const onSaveShopConfig = vi.fn().mockResolvedValue(true);
    const onSaveItems = vi.fn().mockResolvedValue(true);
    const onClose = vi.fn();

    renderWithQuery(
      <LowStockSettingsModal
        open
        onClose={onClose}
        shopProfile={{
          id: 1,
          low_stock_config: { ...DEFAULT_LOW_STOCK_CONFIG },
        }}
        inventory={[
          { id: 10, item_name: "Bleach", item_classification: "Bleach", stock: 2, low_stock_notify: true, low_stock_threshold: null },
          { id: 11, item_name: "Ariel", item_classification: "Detergent", stock: 12, low_stock_notify: true, low_stock_threshold: null },
        ]}
        onSaveShopConfig={onSaveShopConfig}
        onSaveItems={onSaveItems}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "8h" }));
    fireEvent.change(screen.getByLabelText("Default low-stock threshold"), {
      target: { value: "6" },
    });
    fireEvent.click(screen.getByLabelText("Notify low stock for Bleach"));
    fireEvent.change(screen.getByLabelText("Low-stock threshold for Ariel"), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Alert Settings" }));

    await waitFor(() => expect(onSaveShopConfig).toHaveBeenCalledTimes(1));
    expect(onSaveShopConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        default_threshold: 6,
        reminder_interval_hours: 8,
      })
    );
    expect(onSaveItems).toHaveBeenCalledWith([
      { id: 10, low_stock_notify: false, low_stock_threshold: null },
      { id: 11, low_stock_notify: true, low_stock_threshold: 20 },
    ]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
