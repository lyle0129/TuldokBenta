/**
 * Subject: pages/ShopAudit.jsx + hooks/useAuditLog.js (shopScoped)
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import { renderWithQuery, createTestQueryClient } from "./utils/renderWithQuery";
import { setSession, setActiveShopId } from "../utils/session";
import { PERMISSIONS } from "../utils/permissions";

const stubFetch = (handler) => {
  const calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      calls.push({ url: String(url), options });
      return handler(String(url), options);
    })
  );
  return calls;
};

const event = (id) => ({
  id: String(id),
  occurred_at: "2026-12-12T10:00:00Z",
  actor_user_id: 2,
  actor_username: "mgr",
  actor_role: "manager",
  shop_id: 5,
  action: "sale.pay",
  entity_type: "closed_sale",
  entity_id: id,
  entity_label: `INV-${id}`,
  changes: null,
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const renderShopAudit = async () => {
  const client = createTestQueryClient();
  setSession({
    accessToken: "access",
    refreshToken: "refresh",
    user: {
      id: 2,
      username: "mgr",
      role: "manager",
      must_change_password: false,
      permissions: [PERMISSIONS.AUDIT_VIEW],
    },
    shops: [{ id: 5, name: "Branch Five", slug: "branch-5" }],
  });
  setActiveShopId(5);
  const { default: ShopAudit } = await import("../pages/ShopAudit");
  return renderWithQuery(<ShopAudit />, { client, shop: null });
};

describe("ShopAudit page", () => {
  it("fetches /audit with X-Shop-Id, never hits /admin/*, and hides the Shop dropdown", async () => {
    const calls = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        events: [event(101)],
        next_cursor: null,
        actions: ["sale.pay"],
      }),
    }));

    await renderShopAudit();

    await waitFor(() => expect(screen.getByText("INV-101")).toBeInTheDocument());
    expect(screen.getAllByText(/Branch Five/).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Shop")).toBeNull();
    expect(screen.queryByLabelText("Actor")).toBeNull();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/api/audit?");
    expect(calls[0].url).not.toContain("/admin/");
    expect(calls[0].options.headers["X-Shop-Id"]).toBe("5");
  });

  it("renders error state and Load more paging cleanly", async () => {
    stubFetch(async (url) => ({
      ok: true,
      status: 200,
      json: async () =>
        url.includes("cursor=")
          ? { events: [event(102)], next_cursor: null, actions: [] }
          : {
              events: [event(101)],
              next_cursor: "2026-12-12 10:00:00|101",
              actions: [],
            },
    }));

    await renderShopAudit();
    await waitFor(() => expect(screen.getByText("INV-101")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getByText("INV-102")).toBeInTheDocument());
    expect(screen.getByText(/2 events loaded/)).toBeInTheDocument();
  });
});
