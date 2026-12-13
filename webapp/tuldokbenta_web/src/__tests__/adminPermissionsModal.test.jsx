/**
 * Subject: pages/AdminUsers.jsx + components/admin/UserPermissionsModal.jsx
 */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithQuery, createTestQueryClient } from "./utils/renderWithQuery";
import { setSession, setActiveShopId } from "../utils/session";
import { PERMISSIONS } from "../utils/permissions";

const apiRequest = vi.fn();
vi.mock("../api", async (importOriginal) => {
  const orig = await importOriginal();
  return {
    ...orig,
    apiRequest: (...args) => apiRequest(...args),
    updateUserPermissions: (id, permissions) =>
      apiRequest(`/admin/users/${id}/permissions`, {
        method: "PUT",
        body: { permissions },
      }),
  };
});

const SHOPS = [{ id: 1, name: "Spincredible", slug: "spincredible", is_active: true }];
const USERS = [
  {
    id: 1,
    username: "boss",
    full_name: "Super Boss",
    role: "super_admin",
    is_active: true,
    must_change_password: false,
    last_login_at: "2026-12-01T00:00:00Z",
    shop_ids: [],
  },
  {
    id: 2,
    username: "mgr",
    full_name: "Branch Manager",
    role: "manager",
    is_active: true,
    must_change_password: false,
    last_login_at: null,
    shop_ids: [1],
    permissions: [
      PERMISSIONS.TRASH_VIEW,
      PERMISSIONS.EXPENSES_MANAGE,
      PERMISSIONS.REPORTS_PNL,
    ],
  },
  {
    id: 3,
    username: "cashier",
    full_name: "Till Worker",
    role: "worker",
    is_active: true,
    must_change_password: false,
    last_login_at: null,
    shop_ids: [1],
  },
];

beforeEach(() => {
  apiRequest.mockReset();
});

const renderAdminUsers = async () => {
  const client = createTestQueryClient();
  setSession({
    accessToken: "access",
    refreshToken: "refresh",
    user: { id: 1, username: "boss", role: "super_admin", must_change_password: false },
    shops: SHOPS,
  });
  setActiveShopId(1);
  const { default: AdminUsers } = await import("../pages/AdminUsers");
  return renderWithQuery(<AdminUsers />, { client, shop: null });
};

describe("AdminUsers Permissions Modal", () => {
  it("shows Permissions button only on manager rows", async () => {
    apiRequest.mockImplementation((path) => {
      if (path === "/admin/users") return Promise.resolve(USERS);
      if (path === "/admin/shops") return Promise.resolve(SHOPS);
      return Promise.resolve({});
    });

    await renderAdminUsers();
    await waitFor(() => expect(screen.getByText("Branch Manager")).toBeInTheDocument());

    const permButtons = screen.getAllByRole("button", { name: "Permissions" });
    expect(permButtons).toHaveLength(1);
  });

  it("opens modal with 7 permissions, (Default) badges, and saves PUT /admin/users/:id/permissions", async () => {
    let usersList = USERS;
    apiRequest.mockImplementation((path, options) => {
      if (path === "/admin/users") return Promise.resolve(usersList);
      if (path === "/admin/shops") return Promise.resolve(SHOPS);
      if (path === "/admin/users/2/permissions" && options?.method === "PUT") {
        usersList = usersList.map((u) =>
          u.id === 2
            ? {
                ...u,
                permissions: Object.entries(options.body.permissions)
                  .filter(([, v]) => v)
                  .map(([k]) => k),
              }
            : u
        );
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve({});
    });

    await renderAdminUsers();
    await waitFor(() => expect(screen.getByText("Branch Manager")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Permissions" }));

    const dialog = screen.getByRole("dialog", { name: /Permissions · Branch Manager/i });
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(7);
    expect(within(dialog).getAllByText("(Default)")).toHaveLength(3);

    // Check audit.view (currently off) and uncheck reports.pnl (currently on)
    const auditCheckbox = within(dialog).getByLabelText(/View Shop Audit Log/i);
    const pnlCheckbox = within(dialog).getByLabelText(/View Profit & Loss Reports/i);
    expect(auditCheckbox).not.toBeChecked();
    expect(pnlCheckbox).toBeChecked();

    fireEvent.click(auditCheckbox);
    fireEvent.click(pnlCheckbox);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Permissions" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const putCall = apiRequest.mock.calls.find(
      ([p, o]) => p === "/admin/users/2/permissions" && o?.method === "PUT"
    );
    expect(putCall).toBeTruthy();
    expect(putCall[1].body.permissions).toEqual({
      "trash.view": true,
      "trash.restore": false,
      "audit.view": true,
      "sales.correct_dates": false,
      "workers.manage": false,
      "expenses.manage": true,
      "reports.pnl": false,
    });

    // adminUsers was refreshed after save
    const userGets = apiRequest.mock.calls.filter(([p]) => p === "/admin/users");
    expect(userGets.length).toBeGreaterThanOrEqual(2);
  });
});
