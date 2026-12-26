import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";
import { clearSession } from "../utils/session";
import {
  buildMonthDays,
  currentMonthString,
  formatTimeRange,
  shiftMonth,
} from "../hooks/useSchedules";
import Schedules from "../pages/Schedules";
import MySchedule from "../pages/MySchedule";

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

describe("schedule calendar helpers", () => {
  it("computes days in leap and non-leap months and shifts months cleanly", () => {
    expect(buildMonthDays("2024-02")).toHaveLength(29);
    expect(buildMonthDays("2025-02")).toHaveLength(28);
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(formatTimeRange("08:00:00", "17:00:00")).toBe("08:00–17:00");
    expect(formatTimeRange("08:00", null)).toBe("From 08:00");
    expect(formatTimeRange(null, null)).toBe("");
  });
});

describe("Schedules (manager grid)", () => {
  it("loads workers & shifts, edits a cell, fills weekdays, and saves bulk updates", async () => {
    const initialMonth = currentMonthString();
    const workers = [
      { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
      { user_id: 11, username: "ben", full_name: "Ben Cruz", role: "worker", is_active: true },
    ];

    const bulkRequests = [];
    const fetchMock = vi.fn((url, options) => {
      const u = String(url);
      if (u.includes("/schedules/bulk")) {
        const body = JSON.parse(options.body);
        bulkRequests.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            month: body.month,
            upserted_count: body.entries.filter((e) => e.action !== "delete").length,
            deleted_count: body.entries.filter((e) => e.action === "delete").length,
            upserted: [],
            deleted: [],
          })
        );
      }

      const monthMatch = /month=(\d{4}-\d{2})/.exec(u);
      const reqMonth = monthMatch ? monthMatch[1] : initialMonth;
      return Promise.resolve(
        jsonResponse(200, {
          month: reqMonth,
          start_date: `${reqMonth}-01`,
          end_date: `${reqMonth}-31`,
          days_in_month: 31,
          workers,
          schedules:
            reqMonth === "2026-12"
              ? [
                  {
                    id: 1,
                    shop_id: 1,
                    user_id: 10,
                    duty_date: "2026-12-01",
                    shift_label: "Opening",
                    start_time: "07:00:00",
                    end_time: "15:00:00",
                    notes: "Open till",
                  },
                ]
              : [],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<Schedules />);

    // Switch to Grid view and deterministic December 2026
    fireEvent.click(screen.getByRole("tab", { name: "Grid" }));
    const monthInput = screen.getByLabelText("Schedule month");
    fireEvent.change(monthInput, { target: { value: "2026-12" } });

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Ana Santos")).toBeInTheDocument();
    expect(within(table).getByText("Ben Cruz")).toBeInTheDocument();

    // Existing shift appears on 2026-12-01 for Ana
    const anaDay1Btn = screen.getByRole("button", {
      name: "Ana Santos on 2026-12-01: Opening",
    });
    expect(anaDay1Btn).toBeInTheDocument();

    // Edit Ben's 2026-12-02 cell via modal
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ben Cruz on 2026-12-02: Unassigned",
      })
    );

    const dialog = screen.getByRole("dialog", { name: "Ben Cruz · 2026-12-02" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Closing" }));
    fireEvent.change(within(dialog).getByLabelText("Notes (optional)"), {
      target: { value: "Lock up" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply Shift" }));

    expect(
      screen.getByRole("button", { name: "Ben Cruz on 2026-12-02: Closing" })
    ).toBeInTheDocument();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();

    // Save schedule
    fireEvent.click(screen.getByRole("button", { name: "Save Schedule" }));

    await waitFor(() => expect(bulkRequests).toHaveLength(1));
    expect(bulkRequests[0]).toEqual({
      month: "2026-12",
      entries: [
        {
          user_id: 11,
          duty_date: "2026-12-02",
          action: "upsert",
          shift_label: "Closing",
          start_time: "13:00",
          end_time: "21:00",
          notes: "Lock up",
        },
      ],
    });

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Saved December 2026 schedule (1 updated, 0 cleared)."
      )
    );
  });

  it("quick-fills weekdays Full Day for selected worker", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        jsonResponse(200, {
          month: "2026-12",
          start_date: "2026-12-01",
          end_date: "2026-12-31",
          days_in_month: 31,
          workers: [
            { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
          ],
          schedules: [],
        })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<Schedules />);
    fireEvent.click(screen.getByRole("tab", { name: "Grid" }));
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Ana Santos")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Fill Weekdays Full Day" })
    );

    // December 2026 has 23 weekdays (Tue Dec 1 .. Thu Dec 31)
    expect(screen.getByText("23 unsaved changes")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-01: Full Day" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-05: Unassigned" })
    ).toBeInTheDocument();
  });
});

describe("Schedules (monthly calendar view)", () => {
  const buildFetch = () => {
    const bulkRequests = [];
    const fetchMock = vi.fn((url, options) => {
      const u = String(url);
      if (u.includes("/schedules/bulk")) {
        const body = JSON.parse(options.body);
        bulkRequests.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            month: body.month,
            upserted_count: body.entries.filter((e) => e.action !== "delete").length,
            deleted_count: body.entries.filter((e) => e.action === "delete").length,
            upserted: [],
            deleted: [],
          })
        );
      }
      return Promise.resolve(
        jsonResponse(200, {
          month: "2026-12",
          start_date: "2026-12-01",
          end_date: "2026-12-31",
          days_in_month: 31,
          workers: [
            { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
            { user_id: 11, username: "ben", full_name: "Ben Cruz", role: "worker", is_active: true },
          ],
          schedules: [
            {
              id: 1,
              shop_id: 1,
              user_id: 10,
              duty_date: "2026-12-01",
              shift_label: "Opening",
              start_time: "07:00:00",
              end_time: "15:00:00",
              notes: "Open till",
            },
          ],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    return { bulkRequests };
  };

  it("defaults to Calendar view, edits a shift chip, and preserves drafts across Calendar/Grid toggle", async () => {
    buildFetch();
    renderWithQuery(<Schedules />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    expect(screen.getByRole("tab", { name: "Calendar" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    const anaChip = await screen.findByRole("button", {
      name: "Ana Santos on 2026-12-01: Opening",
    });
    expect(anaChip).toBeInTheDocument();
    expect(screen.getByText(/Assigned Shifts:/)).toBeInTheDocument();

    // Edit existing chip on calendar
    fireEvent.click(anaChip);
    const dialog = screen.getByRole("dialog", { name: "Ana Santos · 2026-12-01" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Closing" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply Shift" }));

    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-01: Closing" })
    ).toBeInTheDocument();

    // Switch to Grid -> staged edit persists
    fireEvent.click(screen.getByRole("tab", { name: "Grid" }));
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-01: Closing" })
    ).toBeInTheDocument();

    // Switch back to Calendar -> still persists
    fireEvent.click(screen.getByRole("tab", { name: "Calendar" }));
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-01: Closing" })
    ).toBeInTheDocument();
  });

  it("assigns a shift via + button with worker picker and supports single-worker filter", async () => {
    buildFetch();
    renderWithQuery(<Schedules />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    await screen.findByRole("button", {
      name: "Ana Santos on 2026-12-01: Opening",
    });

    // Click + on 2026-12-02 in All Workers mode -> shows Worker picker
    fireEvent.click(
      screen.getByRole("button", { name: "Assign shift on 2026-12-02" })
    );
    const dialog = screen.getByRole("dialog", { name: /2026-12-02/ });
    const workerSelect = within(dialog).getByLabelText("Worker");
    fireEvent.change(workerSelect, { target: { value: "11" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Half Day" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply Shift" }));

    expect(
      screen.getByRole("button", { name: "Ben Cruz on 2026-12-02: Half Day" })
    ).toBeInTheDocument();

    // Filter calendar to Ana -> Ben's chip hides
    fireEvent.change(screen.getByLabelText("Filter calendar by worker"), {
      target: { value: "10" },
    });
    expect(
      screen.queryByRole("button", { name: "Ben Cruz on 2026-12-02: Half Day" })
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-01: Opening" })
    ).toBeInTheDocument();

    // Clicking + in single-worker mode opens directly for Ana without Worker picker
    fireEvent.click(
      screen.getByRole("button", { name: "Assign shift on 2026-12-03" })
    );
    const anaDialog = screen.getByRole("dialog", { name: "Ana Santos · 2026-12-03" });
    expect(within(anaDialog).queryByLabelText("Worker")).toBeNull();
    fireEvent.click(within(anaDialog).getByRole("button", { name: "Apply Shift" }));
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-03: Full Day" })
    ).toBeInTheDocument();
  });

  it("reflects quick-fill weekdays immediately on Calendar and saves via bulk API", async () => {
    const { bulkRequests } = buildFetch();
    renderWithQuery(<Schedules />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    await screen.findByRole("button", {
      name: "Ana Santos on 2026-12-01: Opening",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Fill Weekdays Full Day" })
    );

    expect(screen.getByText("23 unsaved changes")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-01: Full Day" })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save Schedule" }));
    await waitFor(() => expect(bulkRequests).toHaveLength(1));
    expect(bulkRequests[0].entries).toHaveLength(23);
  });

  it("supports multi-shop display, filtering, quick-fill target shop, and moving a shift between shops", async () => {
    const bulkRequests = [];
    const fetchMock = vi.fn((url, options) => {
      const u = String(url);
      if (u.includes("/schedules/bulk")) {
        const body = JSON.parse(options.body);
        bulkRequests.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            month: body.month,
            upserted_count: body.entries.filter((e) => e.action !== "delete").length,
            deleted_count: body.entries.filter((e) => e.action === "delete").length,
            upserted: [],
            deleted: [],
          })
        );
      }
      return Promise.resolve(
        jsonResponse(200, {
          month: "2026-12",
          start_date: "2026-12-01",
          end_date: "2026-12-31",
          days_in_month: 31,
          scope: "all",
          shops: [
            { id: 1, name: "Main Branch" },
            { id: 2, name: "West Branch" },
          ],
          workers: [
            { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
          ],
          schedules: [
            {
              id: 1,
              shop_id: 1,
              shop_name: "Main Branch",
              user_id: 10,
              duty_date: "2026-12-01",
              shift_label: "Opening",
              start_time: "07:00:00",
              end_time: "15:00:00",
              notes: null,
            },
            {
              id: 2,
              shop_id: 2,
              shop_name: "West Branch",
              user_id: 10,
              duty_date: "2026-12-02",
              shift_label: "Closing",
              start_time: "13:00:00",
              end_time: "21:00:00",
              notes: null,
            },
          ],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<Schedules />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    const mainChip = await screen.findByRole("button", {
      name: "Ana Santos on 2026-12-01: Opening at Main Branch",
    });
    const westChip = screen.getByRole("button", {
      name: "Ana Santos on 2026-12-02: Closing at West Branch",
    });
    expect(westChip).toBeInTheDocument();

    // All Shops view shows the shared shop color legend and per-shop chip colors
    const shopLegend = screen.getByLabelText("Shop color legend");
    expect(within(shopLegend).getByText("Main Branch")).toBeInTheDocument();
    expect(within(shopLegend).getByText("West Branch")).toBeInTheDocument();
    expect(mainChip).toHaveClass("bg-blue-100");
    expect(westChip).toHaveClass("bg-emerald-100");

    // Filter to West Branch only
    fireEvent.change(screen.getByLabelText("Filter calendar by shop"), {
      target: { value: "2" },
    });
    expect(
      screen.queryByRole("button", {
        name: "Ana Santos on 2026-12-01: Opening at Main Branch",
      })
    ).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Ana Santos on 2026-12-02: Closing at West Branch",
      })
    ).toBeInTheDocument();

    // Reset to All Shops and move Main Branch shift on Dec 1 to West Branch
    fireEvent.change(screen.getByLabelText("Filter calendar by shop"), {
      target: { value: "" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ana Santos on 2026-12-01: Opening at Main Branch",
      })
    );
    const dialog = screen.getByRole("dialog", { name: "Ana Santos · 2026-12-01" });
    fireEvent.change(within(dialog).getByLabelText("Shift shop"), {
      target: { value: "2" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply Shift" }));

    expect(
      screen.getByRole("button", {
        name: "Ana Santos on 2026-12-01: Opening at West Branch",
      })
    ).toBeInTheDocument();
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save Schedule" }));
    await waitFor(() => expect(bulkRequests).toHaveLength(1));
    expect(bulkRequests[0].entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          user_id: 10,
          duty_date: "2026-12-01",
          action: "delete",
        }),
        expect.objectContaining({
          shop_id: 2,
          user_id: 10,
          duty_date: "2026-12-01",
          action: "upsert",
          shift_label: "Opening",
        }),
      ])
    );

    // Quick-fill targeting West Branch
    fireEvent.change(screen.getByLabelText("Quick-fill shop"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fill Weekdays Full Day" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Schedule" }));
    await waitFor(() => expect(bulkRequests).toHaveLength(2));
    expect(bulkRequests[1].entries.every((e) => e.shop_id === 2)).toBe(true);
  });

  it("renders compact 7-column mobile calendar grid and opens day detail modal on tap", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, {
            month: "2026-12",
            start_date: "2026-12-01",
            end_date: "2026-12-31",
            days_in_month: 31,
            scope: "all",
            shops: [{ id: 1, name: "Main Branch" }],
            workers: [
              { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
            ],
            schedules: [
              {
                id: 1,
                shop_id: 1,
                shop_name: "Main Branch",
                user_id: 10,
                duty_date: "2026-12-01",
                shift_label: "Opening",
                start_time: "07:00:00",
                end_time: "15:00:00",
                notes: "Early open",
              },
            ],
          })
        )
      )
    );

    renderWithQuery(<Schedules />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    const mobileGrid = await screen.findByTestId("schedule-calendar-mobile-grid");
    fireEvent.click(
      within(mobileGrid).getByRole("button", {
        name: "View shifts on 2026-12-01",
      })
    );

    const dayDialog = screen.getByRole("dialog", {
      name: "Shifts on 2026-12-01 (Tue)",
    });
    expect(within(dayDialog).getByText("Ana Santos")).toBeInTheDocument();
    expect(within(dayDialog).getByText("Opening")).toBeInTheDocument();
    expect(within(dayDialog).getByText("Early open")).toBeInTheDocument();

    // Tapping a shift card inside the day modal opens the edit shift modal
    fireEvent.click(within(dayDialog).getByRole("button", { name: /Ana Santos/i }));
    const editDialog = screen.getByRole("dialog", { name: "Ana Santos · 2026-12-01" });
    fireEvent.click(within(editDialog).getByRole("button", { name: "Cancel" }));

    // Tapping an empty date shows empty state and Assign Shift button
    fireEvent.click(
      within(mobileGrid).getByRole("button", {
        name: "View shifts on 2026-12-02",
      })
    );
    const emptyDialog = screen.getByRole("dialog", {
      name: "Shifts on 2026-12-02 (Wed)",
    });
    expect(
      within(emptyDialog).getByText("No shifts scheduled for this date.")
    ).toBeInTheDocument();
    expect(
      within(emptyDialog).getByRole("button", { name: "Assign Shift" })
    ).toBeInTheDocument();
  });
});

describe("MySchedule (worker read-only view)", () => {
  it("renders signed-in worker's assigned shifts for selected month without edit controls", async () => {
    const requestedUrls = [];
    const fetchMock = vi.fn((url) => {
      const u = String(url);
      requestedUrls.push(u);
      const monthMatch = /month=(\d{4}-\d{2})/.exec(u);
      const reqMonth = monthMatch ? monthMatch[1] : "2026-12";
      return Promise.resolve(
        jsonResponse(200, {
          month: reqMonth,
          start_date: `${reqMonth}-01`,
          end_date: `${reqMonth}-31`,
          days_in_month: 31,
          schedules:
            reqMonth === "2026-12"
              ? [
                  {
                    id: 5,
                    shop_id: 1,
                    shop_name: "Main Branch",
                    user_id: 1,
                    duty_date: "2026-12-10",
                    shift_label: "Full Day",
                    start_time: "08:00:00",
                    end_time: "17:00:00",
                    notes: "Main counter",
                  },
                ]
              : [],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<MySchedule />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    await waitFor(() =>
      expect(screen.getByText("2026-12-10")).toBeInTheDocument()
    );
    expect(screen.getAllByText("Main Branch").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Full Day").length).toBeGreaterThan(0);
    expect(screen.getAllByText("08:00–17:00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Main counter").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Save Schedule" })).toBeNull();

    // Navigating to next month requests 2027-01
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() =>
      expect(
        requestedUrls.some((u) => u.includes("/schedules/mine?month=2027-01"))
      ).toBe(true)
    );
    expect(
      await screen.findByText("No shifts scheduled for January 2027.")
    ).toBeInTheDocument();
  });

  it("renders compact 7-column mobile calendar grid and opens read-only day detail modal on tap", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, {
            month: "2026-12",
            start_date: "2026-12-01",
            end_date: "2026-12-31",
            days_in_month: 31,
            schedules: [
              {
                id: 5,
                shop_id: 1,
                shop_name: "Main Branch",
                user_id: 1,
                duty_date: "2026-12-10",
                shift_label: "Full Day",
                start_time: "08:00:00",
                end_time: "17:00:00",
                notes: "Main counter",
              },
            ],
          })
        )
      )
    );

    renderWithQuery(<MySchedule />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    const mobileGrid = await screen.findByTestId("my-schedule-mobile-grid");
    fireEvent.click(
      within(mobileGrid).getByRole("button", {
        name: "View schedule on 2026-12-10",
      })
    );

    const dialog = screen.getByRole("dialog", {
      name: "Schedule · 2026-12-10 (Thu)",
    });
    expect(within(dialog).getByText("Main Branch")).toBeInTheDocument();
    expect(within(dialog).getByText("Full Day")).toBeInTheDocument();
    expect(within(dialog).getByText("08:00–17:00")).toBeInTheDocument();
    expect(within(dialog).getByText("Main counter")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Save Schedule" })).toBeNull();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" })[0]);

    fireEvent.click(
      within(mobileGrid).getByRole("button", {
        name: "View schedule on 2026-12-11",
      })
    );
    const emptyDialog = screen.getByRole("dialog", {
      name: "Schedule · 2026-12-11 (Fri)",
    });
    expect(
      within(emptyDialog).getByText("No shift scheduled for this date.")
    ).toBeInTheDocument();
  });
});
