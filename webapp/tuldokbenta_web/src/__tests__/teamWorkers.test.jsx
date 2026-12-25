/**
 * Subject: pages/TeamWorkers.jsx + hooks/useTeamWorkers.js
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import { renderWithQuery, createTestQueryClient } from "./utils/renderWithQuery";
import { setSession, setActiveShopId } from "../utils/session";
import { PERMISSIONS } from "../utils/permissions";

const INITIAL_WORKERS = [
  {
    id: 10,
    username: "ana",
    full_name: "Ana Cruz",
    role: "worker",
    is_active: true,
    must_change_password: false,
    last_login_at: null,
  },
];

const setupFetch = () => {
  let workers = [...INITIAL_WORKERS];
  const calls = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      const method = options?.method ?? "GET";
      const body = options?.body ? JSON.parse(options.body) : undefined;
      const u = String(url);
      calls.push({ url: u, method, body, headers: options?.headers });

      if (u.endsWith("/team/workers/clock-in-candidates") && method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { id: 10, username: "ana", full_name: "Ana Cruz", is_active: true },
            { id: 30, username: "rhod", full_name: "Rhod", is_active: true },
          ],
        };
      }
      if (u.endsWith("/team/workers/10/kiosk-workers") && method === "PUT") {
        workers = workers.map((w) =>
          w.id === 10 ? { ...w, kiosk_worker_ids: body.worker_ids } : w
        );
        return { ok: true, status: 200, json: async () => workers[0] };
      }
      if (u.endsWith("/team/workers") && method === "GET") {
        return { ok: true, status: 200, json: async () => workers };
      }
      if (u.endsWith("/team/workers") && method === "POST") {
        const created = {
          id: 11,
          username: body.username,
          full_name: body.full_name,
          role: "worker",
          is_active: true,
          must_change_password: true,
          last_login_at: null,
        };
        workers = [...workers, created];
        return { ok: true, status: 201, json: async () => created };
      }
      if (u.endsWith("/team/workers/10") && method === "PUT") {
        workers = workers.map((w) =>
          w.id === 10 ? { ...w, full_name: body.full_name } : w
        );
        return { ok: true, status: 200, json: async () => workers[0] };
      }
      if (u.endsWith("/team/workers/10/deactivate") && method === "POST") {
        workers = workers.map((w) =>
          w.id === 10 ? { ...w, is_active: false } : w
        );
        return { ok: true, status: 200, json: async () => workers[0] };
      }
      if (u.endsWith("/team/workers/10/reactivate") && method === "POST") {
        workers = workers.map((w) =>
          w.id === 10 ? { ...w, is_active: true } : w
        );
        return { ok: true, status: 200, json: async () => workers[0] };
      }
      if (u.endsWith("/team/workers/10/reset-password") && method === "POST") {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }

      return { ok: true, status: 200, json: async () => ({}) };
    })
  );

  return calls;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const renderTeamWorkers = async () => {
  const client = createTestQueryClient();
  setSession({
    accessToken: "access",
    refreshToken: "refresh",
    user: {
      id: 2,
      username: "mgr",
      role: "manager",
      must_change_password: false,
      permissions: [PERMISSIONS.WORKERS_MANAGE],
    },
    shops: [{ id: 3, name: "Branch Three", slug: "branch-3" }],
  });
  setActiveShopId(3);
  const { default: TeamWorkers } = await import("../pages/TeamWorkers");
  return renderWithQuery(<TeamWorkers />, { client, shop: null });
};

describe("TeamWorkers page", () => {
  it("lists workers, creates a worker without role/shop selectors, edits, toggles active, and resets password", async () => {
    const calls = setupFetch();
    await renderTeamWorkers();

    await waitFor(() => expect(screen.getByText("Ana Cruz")).toBeInTheDocument());
    expect(calls[0].headers["X-Shop-Id"]).toBe("3");

    // 1. Create Worker modal
    fireEvent.click(screen.getByRole("button", { name: "New Worker" }));
    const addDialog = screen.getByRole("dialog", { name: "New Worker" });
    expect(within(addDialog).queryByLabelText(/role/i)).toBeNull();
    expect(within(addDialog).queryByText(/Assigned Shops/i)).toBeNull();

    fireEvent.change(within(addDialog).getByLabelText("Full Name"), {
      target: { value: "Ben Tan" },
    });
    fireEvent.change(within(addDialog).getByLabelText("Username"), {
      target: { value: "Ben" },
    });
    fireEvent.change(within(addDialog).getByLabelText("Initial Password"), {
      target: { value: "secret123" },
    });
    fireEvent.click(within(addDialog).getByRole("button", { name: "Create Worker" }));

    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Worker Account Created" })).toBeInTheDocument()
    );
    const postCall = calls.find((c) => c.method === "POST" && c.url.endsWith("/team/workers"));
    expect(postCall.body).toEqual({
      username: "ben",
      full_name: "Ben Tan",
      password: "secret123",
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.getByText("Ben Tan")).toBeInTheDocument());

    // 2. Edit Worker modal (Ana Cruz)
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    const editDialog = screen.getByRole("dialog", { name: "Edit ana" });
    expect(within(editDialog).getByLabelText("Username")).toBeDisabled();
    expect(within(editDialog).queryByLabelText(/role/i)).toBeNull();

    fireEvent.change(within(editDialog).getByLabelText("Full Name"), {
      target: { value: "Ana Cruz-Reyes" },
    });
    fireEvent.click(within(editDialog).getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(screen.getByText("Ana Cruz-Reyes")).toBeInTheDocument());

    // 3. Deactivate & Reactivate
    fireEvent.click(screen.getAllByRole("button", { name: "Deactivate" })[0]);
    const confirmDeactivate = screen.getByRole("dialog", { name: "Deactivate Worker" });
    fireEvent.click(within(confirmDeactivate).getByRole("button", { name: "Deactivate" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reactivate" })).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole("button", { name: "Reactivate" }));
    const confirmReactivate = screen.getByRole("dialog", { name: "Reactivate Worker" });
    fireEvent.click(within(confirmReactivate).getByRole("button", { name: "Reactivate" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Reactivate" })).toBeNull()
    );

    // 4. Reset Password
    fireEvent.click(screen.getAllByRole("button", { name: "Password" })[0]);
    const pwDialog = screen.getByRole("dialog", { name: "Reset password for ana" });
    fireEvent.change(within(pwDialog).getByLabelText("New Password"), {
      target: { value: "resetpass123" },
    });
    fireEvent.click(within(pwDialog).getByRole("button", { name: "Reset Password" }));

    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Password Reset" })).toBeInTheDocument()
    );
    expect(
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.endsWith("/team/workers/10/reset-password") &&
          c.body.password === "resetpass123"
      )
    ).toBe(true);

    // 5. Configure Time Clock workers from cross-shop candidates
    fireEvent.click(screen.getAllByRole("button", { name: "Time Clock" })[0]);
    const kioskDialog = screen.getByRole("dialog", {
      name: "Time Clock Workers for ana",
    });
    const rhodCheckbox = await within(kioskDialog).findByLabelText(/Rhod/);
    fireEvent.click(rhodCheckbox);
    fireEvent.click(
      within(kioskDialog).getByRole("button", { name: "Save Time Clock List" })
    );

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PUT" &&
            c.url.endsWith("/team/workers/10/kiosk-workers") &&
            JSON.stringify(c.body.worker_ids) === "[30]"
        )
      ).toBe(true)
    );
    expect(await screen.findByText("Time Clock: Rhod")).toBeInTheDocument();
  });
});
