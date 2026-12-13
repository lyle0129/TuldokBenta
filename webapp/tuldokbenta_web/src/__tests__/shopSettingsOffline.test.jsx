import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import ShopSettings from "../pages/ShopSettings";

const updateProfile = vi.fn();
const refreshOffline = vi.fn();

const mockProfile = {
  id: 1,
  name: "Branch One",
  address_line: "Rizal St",
  contact_number: "0917",
  logo_url: null,
  logo_data_url: null,
  receipt_footer: "Thank you!",
  receipt_paper_width_mm: 58,
  invoice_prefix: "INV-",
  offline_config: {
    enabled: true,
    invoice_prefix_override: null,
    excluded_item_ids: [],
    excluded_service_ids: [],
    pinned_item_ids: [1],
    pinned_service_ids: [],
  },
};

vi.mock("../hooks/useShopProfile", () => ({
  useShopProfile: () => ({
    shopProfile: mockProfile,
    isLoading: false,
    error: null,
    mutationError: null,
    isMutating: false,
    updateProfile,
    uploadLogo: vi.fn().mockResolvedValue(true),
    removeLogo: vi.fn().mockResolvedValue(true),
  }),
}));

vi.mock("../hooks/useInventory", () => ({
  useInventory: () => ({
    inventory: [
      { id: 1, item_name: "Ariel" },
      { id: 2, item_name: "Bleach" },
    ],
  }),
}));

vi.mock("../hooks/useServices", () => ({
  useServices: () => ({
    services: [
      { id: 10, service_name: "Full Service" },
      { id: 11, service_name: "Fold" },
    ],
  }),
}));

vi.mock("../hooks/useOfflineCatalog", () => ({
  useOfflineCatalog: () => ({
    lastSyncedAt: "2026-01-01T00:00:00.000Z",
    refresh: refreshOffline,
    isRefreshing: false,
    error: null,
  }),
}));

beforeEach(() => {
  updateProfile.mockReset().mockResolvedValue({ ...mockProfile });
  refreshOffline.mockReset().mockResolvedValue(true);
});

describe("ShopSettings Offline Mode panel", () => {
  it("renders offline config controls, live prefix preview, and Sync Now button", async () => {
    render(<ShopSettings />);

    expect(
      screen.getByRole("heading", { name: /offline mode/i })
    ).toBeInTheDocument();

    const enabledCheckbox = screen.getByLabelText(
      /enable offline sales for this shop/i
    );
    expect(enabledCheckbox).toBeChecked();

    expect(screen.getByText("INV-0001")).toBeInTheDocument();

    const prefixInput = screen.getByLabelText(
      /offline invoice prefix override/i
    );
    fireEvent.change(prefixInput, { target: { value: "OFF-" } });
    expect(screen.getByText("OFF-0001")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /sync now/i }));
    expect(refreshOffline).toHaveBeenCalledTimes(1);
  });

  it("saves updated offline_config through PUT /api/shop-profile", async () => {
    render(<ShopSettings />);

    fireEvent.click(
      screen.getByLabelText(/enable offline sales for this shop/i)
    );
    fireEvent.change(
      screen.getByLabelText(/offline invoice prefix override/i),
      { target: { value: "OFF-" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Exclude Bleach" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin Full Service" }));

    fireEvent.click(
      screen.getByRole("button", { name: /save offline settings/i })
    );

    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1));
    expect(updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Branch One",
        offline_config: {
          enabled: false,
          invoice_prefix_override: "OFF-",
          excluded_item_ids: [2],
          excluded_service_ids: [],
          pinned_item_ids: [1],
          pinned_service_ids: [10],
        },
      })
    );
  });
});
